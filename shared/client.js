// Owner-side SDK used by the site, the MCP server and the tests.
// wallet: { address (0x...), signMessage(string) -> 0x signature (personal_sign), sendTransaction({ to, data }) -> tx hash }
import * as S from "./sealed.js";
export { S };
import { plainOf, buildPlain, alive, createRecall } from "./recall.js";
export { plainOf, buildPlain, alive, createRecall };
export { connectWallet, listWallets } from "./evmwallet.js";

export const CHAIN_ID = 4663;
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const pad32 = (h) => h.replace(/^0x/, "").padStart(64, "0");
// ERC-20 transfer(to, amount) calldata
export const erc20Transfer = (to, amount) => "0xa9059cbb" + pad32(to.toLowerCase()) + pad32(BigInt(amount).toString(16));

export async function waitReceipt(origin, hash, ms = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const r = await fetch(origin + "/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }) });
    const rc = (await r.json()).result;
    if (rc) { if (rc.status !== "0x1") throw new Error("transaction failed on chain"); return rc; }
    await new Promise((x) => setTimeout(x, 1500));
  }
  throw new Error("transaction not confirmed in time: " + hash);
}

export function createClient({ base = "", brand, wallet }) {
  const origin = base || (typeof location !== "undefined" ? location.origin : "");
  let st = null; // { addr, keys, dek, ver, me, pks }
  let embedder = null;
  const engine = createRecall(async () => (typeof embedder === "function" ? (embedder = embedder()) : embedder));
  const api = async (path, opt = {}) => {
    const r = await fetch(base + path, opt);
    const b = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(b.error || "HTTP " + r.status); e.status = r.status; e.body = b; throw e; }
    return b;
  };
  const auth = () => ({ authorization: "Owner " + st.keys.auth, "x-vault": st.addr });
  const post = (path, body, method = "POST") => api(path, { method, headers: { ...auth(), "content-type": "application/json" }, body: JSON.stringify(body) });
  const need = () => { if (!st) throw new Error("vault locked"); };

  async function refresh() {
    const me = await api(`/api/v/${st.addr}/me`, { headers: auth() });
    if (me.wrap) st.dek = S.unwrapKey(me.wrap, st.keys.kemSk);
    st.ver = me.ver; st.me = me;
    st.pks = { owner: me.dsaPk };
    for (const g of me.grants || []) st.pks[g.id] = g.dsaPk;
    return me;
  }

  const c = {
    get address() { return st?.addr; },
    get unlocked() { return !!st; },
    get state() { return st && { address: st.addr, ver: st.ver, agents: st.me.grants, entries: st.me.entries, created: st.me.created }; },

    status: () => api("/api/status"),

    // one wallet signature (two on first use: key + vault creation)
    async unlock() {
      const addr = String(wallet.address).toLowerCase();
      const sig = await wallet.signMessage(S.keyMessage(brand, addr));
      const keys = S.ownerKeys(sig);
      const ex = await api(`/api/v/${addr}/exists`);
      st = { addr, keys };
      if (!ex.exists) {
        const ts = Date.now();
        const signature = await wallet.signMessage(S.initMessage(brand, addr, keys.authHash, keys.kemPk, ts));
        const dek = S.randomBytes(32);
        await api(`/api/v/${addr}/init`, { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ ts, signature, kemPk: keys.kemPk, dsaPk: keys.dsaPk, authHash: keys.authHash, wrap: S.wrapKey(dek, keys.kemPk) }) });
      } else {
        try { await api(`/api/v/${addr}/whoami`, { headers: auth() }); }
        catch (e) { st = null; throw new Error(e.status === 401 ? "This wallet signed differently than when the vault was created. Use the same wallet app." : e.message); }
      }
      const me = await refresh();
      if (me.rotate) await c.rotate();
      return c.state;
    },
    lock() { st = null; },
    async sync() { need(); const me = await refresh(); if (me.rotate) await c.rotate(); return c.state; },

    async memories() {
      need();
      const r = await api(`/api/v/${st.addr}/entries`, { headers: auth() });
      if (r.ver !== st.ver) { await refresh(); return c.memories(); }
      return r.entries.map((entry) => {
        try { return S.openEntry({ vault: st.addr, dek: st.dek, entry, pkOf: (by) => st.pks[by] }); }
        catch { return { id: entry.id, ts: entry.ts, by: entry.by, verified: false, text: "(cannot decrypt)", tags: [] }; }
      }).filter(alive);
    },
    // opts: { pin, ttlDays, expiresAt } ; the vector (if an embedder is set) is sealed with the text
    async remember(text, tags = [], opts = {}) {
      need();
      const plain = buildPlain({ text: String(text), tags, source: "owner", author: "owner", ts: Date.now() }, opts);
      const v = await engine.vectorFor(plain.text + (tags.length ? " " + tags.join(" ") : "")).catch(() => null);
      if (v) { plain.vec = v; plain.vm = "minilm-l6-v2"; }
      const e = S.sealEntry({ vault: st.addr, dek: st.dek, ver: st.ver, by: "owner", dsaSk: st.keys.dsaSk, plain });
      if (plain.exp) e.exp = plain.exp;
      await post(`/api/v/${st.addr}/entries`, e);
      return e.id;
    },
    // re-seal one memory with new pin / expiry (same id, signed again by the owner)
    async update(id, opts = {}) {
      need();
      const m = (await c.memories()).find((x) => x.id === id);
      if (!m) throw new Error("memory not found");
      const plain = plainOf(m);
      if ("pin" in opts) { if (opts.pin) plain.pin = true; else delete plain.pin; }
      if ("ttlDays" in opts || "expiresAt" in opts) { delete plain.exp; Object.assign(plain, buildPlain({}, opts)); }
      const e = S.sealEntry({ vault: st.addr, dek: st.dek, ver: st.ver, by: "owner", dsaSk: st.keys.dsaSk, plain, id });
      if (plain.exp) e.exp = plain.exp;
      await post(`/api/v/${st.addr}/entries`, e);
      return id;
    },
    async recall(query, opts) { return engine.recall(await c.memories(), query, opts); },
    setEmbedder(e) { embedder = e; },
    // items: [{text, tags, pin?, exp?, ts?}] (packs, or a vault export being restored)
    async importMany(items, { onProgress = () => {} } = {}) {
      need();
      const now = Date.now();
      const keep = items.filter((it) => it && typeof it.text === "string" && it.text.trim() && (!it.exp || it.exp > now + 60000));
      const list = [];
      for (const [i, it] of keep.entries()) {
        const plain = { text: it.text, tags: (it.tags || []).map(String).slice(0, 8), source: it.source || "import", author: it.author || "owner", ts: it.ts || now + i };
        if (it.pin) plain.pin = true;
        if (it.exp) plain.exp = it.exp;
        const v = await engine.vectorFor(plain.text + (plain.tags.length ? " " + plain.tags.join(" ") : "")).catch(() => null);
        if (v) { plain.vec = v; plain.vm = "minilm-l6-v2"; }
        const e = S.sealEntry({ vault: st.addr, dek: st.dek, ver: st.ver, by: "owner", dsaSk: st.keys.dsaSk, plain });
        if (plain.exp) e.exp = plain.exp;
        list.push(e);
        onProgress(i + 1, keep.length);
      }
      for (let i = 0; i < list.length; i += 200) await post(`/api/v/${st.addr}/entries`, { entries: list.slice(i, i + 200) });
      return list.length;
    },
    forget: (id) => { need(); return api(`/api/v/${st.addr}/entries/${id}`, { method: "DELETE", headers: auth() }); },

    // agent key = ML-KEM + ML-DSA keypair; the data key is wrapped to it, the string is shown once
    async createAgent({ label = "agent", scope = "read", expiresDays = 0 } = {}) {
      need();
      const a = S.newAgent();
      const id = S.newId();
      await post(`/api/v/${st.addr}/grants`, { id, label, scope, kemPk: a.kemPk, dsaPk: a.dsaPk, tokenHash: a.authHash,
        expires: expiresDays ? Date.now() + expiresDays * 864e5 : null, wrap: S.wrapKey(st.dek, a.kemPk) });
      await refresh();
      const key = S.agentKeyString(st.addr, id, a.seed);
      return { id, label, scope, key };
    },
    async revokeAgent(id) {
      need();
      await api(`/api/v/${st.addr}/grants/${id}`, { method: "DELETE", headers: auth() });
      await refresh();
      return c.rotate();
    },
    // fresh data key, every memory re-sealed and re-signed, wrapped only to owner + live agents
    async rotate() {
      need();
      const mem = await c.memories();
      const dek = S.randomBytes(32);
      const ver = st.ver + 1;
      const entries = mem.filter((m) => m.text !== "(cannot decrypt)").map((m) => S.sealEntry({ vault: st.addr, dek, ver, by: "owner", dsaSk: st.keys.dsaSk, id: m.id,
        plain: { ...plainOf(m), author: m.author || m.by } })).map((e, i) => { const x = mem.filter((m) => m.text !== "(cannot decrypt)")[i]; if (x.exp) e.exp = x.exp; return e; });
      const wraps = { owner: S.wrapKey(dek, st.keys.kemPk) };
      for (const g of st.me.grants || []) if (!g.revoked && (!g.expires || g.expires > Date.now())) wraps[g.id] = S.wrapKey(dek, g.kemPk);
      await post(`/api/v/${st.addr}/rotate`, { ver, entries, wraps });
      await refresh();
      return ver;
    },
    log: () => { need(); return api(`/api/v/${st.addr}/log`, { headers: auth() }); },
    async wipe() { need(); await post(`/api/v/${st.addr}/wipe`, {}); st = null; },

    // ----- packs -----
    packs: (q = "") => api("/api/packs" + (q ? "?q=" + encodeURIComponent(q) : "")),
    myPacks: () => { need(); return api("/api/packs?owner=" + st.addr); },
    // anchor: also send a 0-value tx to yourself carrying the pack fingerprint (Robinhood Chain, gas in ETH)
    async publishPack({ title, about = "", tags = [], priceUsd, memoryIds, anchor = false, preview = "", onStep = () => {} }) {
      need();
      const mem = (await c.memories()).filter((m) => memoryIds.includes(m.id));
      if (!mem.length) throw new Error("pick at least one memory");
      const { kemPk } = await api("/api/seal");
      const p = S.sealPack({ owner: st.addr, dsaSk: st.keys.dsaSk, serverKemPk: kemPk, items: mem.map((m) => ({ text: m.text, tags: m.tags })) });
      onStep("publish");
      await post("/api/packs", { ...p, title, about, tags, priceUsd, items: mem.length, preview });
      if (anchor) {
        try {
          onStep("anchor");
          const hash = await wallet.sendTransaction({ to: st.addr, data: S.anchorData(p.id, S.packDigest(p.ct, p.sig)) });
          onStep("anchoring");
          await waitReceipt(origin, hash);
          await post(`/api/packs/${p.id}/anchor`, { tx: hash });
        } catch (e) { e.published = p.id; throw e; }
      }
      return p.id;
    },
    unpublishPack: (id) => { need(); return api("/api/packs/" + id, { method: "DELETE", headers: auth() }); },

    // x402 from the wallet: USDG transfer on Robinhood Chain, payer signs the claim, decrypt locally
    // resume: { buyer, hash } from an earlier attempt that already paid, so a failed claim never costs twice
    async buyPack(packId, { importIt = false, onStep = () => {}, resume = null } = {}) {
      const buyer = resume?.buyer || S.newKemPair();
      const res = `/api/x402/packs/${packId}`;
      const r1 = await fetch(base + res, { headers: { "x-buyer-key": buyer.kemPk } });
      if (r1.status !== 402) throw new Error((await r1.json()).error || "unexpected " + r1.status);
      const req = (await r1.json()).accepts[0];
      let hash = resume?.hash;
      if (!hash) {
        onStep("pay");
        hash = await wallet.sendTransaction({ to: req.asset, data: erc20Transfer(req.payTo, req.maxAmountRequired) });
        onStep("paid", { buyer, hash });
      }
      onStep("confirm");
      await waitReceipt(origin, hash);
      onStep("claim");
      const signature = await wallet.signMessage(S.claimMessage(packId, hash, buyer.kemPk));
      const xp = btoa(JSON.stringify({ x402Version: 1, scheme: req.scheme, network: req.network, payload: { txHash: hash, signature } }));
      const tx = { hash };
      let body;
      for (let i = 0; i < 6; i++) {
        const r2 = await fetch(base + res, { headers: { "x-buyer-key": buyer.kemPk, "x-payment": xp } });
        body = await r2.json();
        if (r2.ok) break;
        if (!/not found|not mined/.test(body.error || "")) throw new Error(body.error);
        await new Promise((x) => setTimeout(x, 2500));
      }
      const pack = S.openPack(body, buyer.kemSk);
      if (importIt && st) await c.importMany(pack.items.map((i) => ({ ...i, tags: [...(i.tags || []), "pack:" + packId], source: "pack " + body.title })));
      return { ...pack, title: body.title, tx: tx.hash, digest: S.packDigest(body.ct, body.sig) };
    },

    // review a pack you paid for: signed by the paying wallet, checked against the recorded payment
    async reviewPack(packId, tx, stars, text = "") {
      if (!wallet) throw new Error("connect a wallet first");
      const signature = await wallet.signMessage(S.reviewMessage(packId, tx, stars, text));
      const r = await fetch(origin + `/api/packs/${packId}/review`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx, stars, text, signature }) });
      const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.error || "HTTP " + r.status); return b;
    },

    // true when the pack's on-chain anchor carries the fingerprint of what was delivered
    async checkAnchor(pack, digest) {
      if (!pack.anchor) return false;
      const r = await fetch(origin + "/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionByHash", params: [pack.anchor] }) });
      const tx = (await r.json()).result;
      return !!tx && (tx.from || "").toLowerCase() === pack.owner && (tx.input || tx.data || "").toLowerCase() === S.anchorData(pack.id, digest).toLowerCase();
    },

    mcpConfig: (key, url, file) => ({ mcpServers: { [brand.toLowerCase()]: { command: "npx", args: ["-y", `${url}/mcp/${file}`], env: { VAULT_KEY: key } } } }),
  };
  return c;
}

// A teammate (or any holder of a vault key) opening a shared vault in the browser. No wallet needed.
// Same rights as the key: read, or read and write. The owner sees every action in the access log.
export function createKeyClient({ base = "", key }) {
  const k = S.parseAgentKey(String(key).trim());
  const keys = S.agentKeys(k.seed);
  const auth = { authorization: `Agent ${k.grantId}.${keys.auth}` };
  let st = null;
  let embedder = null;
  const engine = createRecall(async () => (typeof embedder === "function" ? (embedder = embedder()) : embedder));
  const api = async (path, opt = {}) => {
    const r = await fetch(base + path, opt);
    const b = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(r.status === 401 ? "This key was closed (revoked) or has expired." : b.error || "HTTP " + r.status); e.status = r.status; throw e; }
    return b;
  };
  async function load() {
    const me = await api(`/api/v/${k.vault}/me`, { headers: auth });
    if (!me.wrap) throw new Error("The owner must open the vault once to finish a key rotation.");
    const pub = await api(`/api/v/${k.vault}/keys`);
    const pks = { owner: pub.dsaPk };
    for (const g of pub.grants || []) pks[g.id] = g.dsaPk;
    st = { me, dek: S.unwrapKey(me.wrap, keys.kemSk), ver: me.ver, pks };
  }
  const name = () => String(st?.me?.label || "teammate").replace(/^team:/, "");
  const c = {
    member: true,
    get unlocked() { return !!st; },
    get state() { return st && { address: k.vault, ver: st.ver, agents: [], scope: st.me.scope, label: name(), id: k.grantId }; },
    async unlock() { await load(); return c.state; },
    async sync() { await load(); return c.state; },
    lock() { st = null; },
    async memories() {
      if (!st) await load();
      const r = await api(`/api/v/${k.vault}/entries`, { headers: auth });
      if (r.ver !== st.ver) { await load(); return c.memories(); }
      return r.entries.map((entry) => {
        try { return S.openEntry({ vault: k.vault, dek: st.dek, entry, pkOf: (by) => st.pks[by] }); }
        catch { return { id: entry.id, ts: entry.ts, by: entry.by, verified: false, text: "(cannot decrypt)", tags: [] }; }
      }).filter(alive);
    },
    async remember(text, tags = [], opts = {}) {
      if (!st) await load();
      if (st.me.scope !== "write") throw new Error("This key is read-only.");
      const plain = buildPlain({ text: String(text), tags, source: name(), author: name(), ts: Date.now() }, opts);
      const v = await engine.vectorFor(plain.text + (tags.length ? " " + tags.join(" ") : "")).catch(() => null);
      if (v) { plain.vec = v; plain.vm = "minilm-l6-v2"; }
      return put(plain);
    },
    async update(id, opts = {}) {
      if (!st) await load();
      if (st.me.scope !== "write") throw new Error("This key is read-only.");
      const m = (await c.memories()).find((x) => x.id === id);
      if (!m) throw new Error("memory not found");
      const plain = plainOf(m);
      if ("pin" in opts) { if (opts.pin) plain.pin = true; else delete plain.pin; }
      if ("ttlDays" in opts || "expiresAt" in opts) { delete plain.exp; Object.assign(plain, buildPlain({}, opts)); }
      return put(plain, id);
    },
    async recall(query, opts) { if (!st) await load(); return engine.recall(await c.memories(), query, opts); },
    setEmbedder(e) { embedder = e; },
    forget: (id) => api(`/api/v/${k.vault}/entries/${id}`, { method: "DELETE", headers: auth }),
  };
  async function put(plain, id) {
    const e = S.sealEntry({ vault: k.vault, dek: st.dek, ver: st.ver, by: k.grantId, dsaSk: keys.dsaSk, plain, id });
    if (plain.exp) e.exp = plain.exp;
    try { await api(`/api/v/${k.vault}/entries`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(e) }); }
    catch (er) { if (er.status === 409) { await load(); return put(plain, id); } throw er; }
    return e.id;
  }
  return c;
}
