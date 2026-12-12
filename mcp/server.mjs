// __BRAND__ MCP server: sealed, post-quantum memory for any AI agent.
// Decryption happens here, on the agent's machine. The server only sees ciphertext.
// env: VAULT_KEY (from the site), VAULT_URL (optional), AGENT_WALLET_KEY (optional, to buy packs over x402)
import { createInterface } from "node:readline";
import { Wallet, JsonRpcProvider } from "ethers";
import * as S from "../shared/sealed.js";
import { createClient } from "../shared/client.js";

const BRAND = "__BRAND__";
const BASE = (process.env.VAULT_URL || "__URL__").replace(/\/$/, "");
const VERSION = "1.0.0";

let ctx = null; // { vault, grantId, keys, auth, dek, ver, scope, pks, cache }

async function http(path, opt = {}) {
  const r = await fetch(BASE + path, opt);
  const t = await r.text();
  let b; try { b = JSON.parse(t); } catch { b = { error: t.slice(0, 200) }; }
  return { status: r.status, body: b, headers: r.headers };
}

async function load(force) {
  if (ctx && !force) return ctx;
  if (!process.env.VAULT_KEY) throw new Error(`VAULT_KEY is not set. Create an agent key on ${BASE} and put it in the MCP config.`);
  const k = S.parseAgentKey(process.env.VAULT_KEY);
  const keys = S.agentKeys(k.seed);
  const auth = { authorization: `Agent ${k.grantId}.${keys.auth}` };
  const me = await http(`/api/v/${k.vault}/me`, { headers: auth });
  if (me.status !== 200) throw new Error(me.body.error === "unauthorized" ? "This agent key was revoked or expired." : "Vault error: " + me.body.error);
  if (!me.body.wrap) throw new Error("Vault key rotation pending: the owner must open the site once.");
  const dek = S.unwrapKey(me.body.wrap, keys.kemSk);
  const pub = await http(`/api/v/${k.vault}/keys`);
  const pks = { owner: pub.body.dsaPk };
  for (const g of pub.body.grants || []) pks[g.id] = g.dsaPk;
  ctx = { vault: k.vault, grantId: k.grantId, keys, auth, dek, ver: me.body.ver, scope: me.body.scope, label: me.body.label, pks, cache: null };
  return ctx;
}

async function memories() {
  const c = await load();
  const r = await http(`/api/v/${c.vault}/entries`, { headers: c.auth });
  if (r.status === 401) { ctx = null; throw new Error("This agent key was revoked or expired."); }
  if (r.body.ver !== c.ver) { await load(true); return memories(); }
  const out = [];
  for (const e of r.body.entries) {
    try { out.push(S.openEntry({ vault: c.vault, dek: c.dek, entry: e, pkOf: (by) => c.pks[by] })); } catch {}
  }
  return out;
}

const fmt = (m) => `[${m.id}] ${new Date(m.ts || 0).toISOString().slice(0, 10)} · ${m.author || m.by}${m.verified ? " · signed ✓" : " · UNVERIFIED"}${m.tags?.length ? " · #" + m.tags.join(" #") : ""}\n${m.text}`;

async function save(text, tags = [], source) {
  const c = await load();
  if (c.scope !== "write") throw new Error("This agent key is read-only.");
  const plain = { text: String(text).slice(0, 20000), tags: (tags || []).map(String).slice(0, 8), source: source || c.label || "agent", author: c.label || c.grantId, ts: Date.now() };
  const e = S.sealEntry({ vault: c.vault, dek: c.dek, ver: c.ver, by: c.grantId, dsaSk: c.keys.dsaSk, plain });
  const r = await http(`/api/v/${c.vault}/entries`, { method: "POST", headers: { ...c.auth, "content-type": "application/json" }, body: JSON.stringify(e) });
  if (r.status === 409) { await load(true); return save(text, tags, source); }
  if (r.status !== 200) throw new Error(r.body.error || "save failed");
  return e.id;
}

// ----- x402: buy one read of a memory pack with the agent's own wallet on Robinhood Chain -----
function agentWallet() {
  const raw = (process.env.AGENT_WALLET_KEY || "").trim();
  if (!raw) throw new Error("AGENT_WALLET_KEY is not set: this agent has no wallet to pay with (a few USDG + a little ETH for gas on Robinhood Chain).");
  const provider = new JsonRpcProvider(BASE + "/api/rpc", 4663, { staticNetwork: true, batchMaxCount: 1 });
  const w = new Wallet(raw.startsWith("0x") ? raw : "0x" + raw, provider);
  return {
    address: w.address.toLowerCase(),
    signMessage: (text) => w.signMessage(text),
    sendTransaction: async ({ to, data }) => (await w.sendTransaction({ to, data, chainId: 4663 })).hash,
  };
}
async function buyPack(packId, importIt) {
  const client = createClient({ base: BASE, brand: BRAND, wallet: agentWallet() });
  const pack = await client.buyPack(packId);
  let imported = 0;
  if (importIt) for (const it of pack.items) { await save(it.text, [...(it.tags || []), "pack:" + packId], "pack " + pack.title); imported++; }
  return { pack, meta: { title: pack.title }, tx: pack.tx, imported };
}

// ----- MCP tools -----
const TOOLS = [
  { name: "recall", description: `Search this user's sealed ${BRAND} memory (post-quantum encrypted, decrypted locally). Use it before answering anything personal or project related.`,
    inputSchema: { type: "object", properties: { query: { type: "string", description: "What to look for" }, limit: { type: "number", description: "Max results (default 8)" }, tag: { type: "string" } }, required: ["query"] } },
  { name: "remember", description: "Save a durable fact, preference or decision into the sealed memory. Encrypted and ML-DSA-65 signed before it leaves this machine.",
    inputSchema: { type: "object", properties: { text: { type: "string" }, tags: { type: "array", items: { type: "string" } } }, required: ["text"] } },
  { name: "recent", description: "List the most recent memories.", inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
  { name: "forget", description: "Delete one memory by id.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "vault_info", description: "Show the vault, this agent's access level and the crypto in use.", inputSchema: { type: "object", properties: {} } },
  { name: "packs_browse", description: "Browse memory packs other people sell per read (x402, paid in USDG on Robinhood Chain).", inputSchema: { type: "object", properties: { query: { type: "string" } } } },
  { name: "pack_buy", description: "Pay one read of a memory pack over x402 with this agent's wallet on Robinhood Chain, decrypt it locally, optionally import it into the vault. Costs real USDG: only call when the user asked for it.",
    inputSchema: { type: "object", properties: { packId: { type: "string" }, import: { type: "boolean", description: "Save the pack into the vault (needs a write key)" } }, required: ["packId"] } },
];

async function runTool(name, a = {}) {
  if (name === "recall") {
    const hits = S.search(await memories(), a.query, Math.min(a.limit || 8, 50), a.tag);
    return hits.length ? hits.map(fmt).join("\n\n") : "No matching memory.";
  }
  if (name === "remember") return "Saved, sealed and signed. id " + (await save(a.text, a.tags));
  if (name === "recent") {
    const all = (await memories()).sort((x, y) => (y.ts || 0) - (x.ts || 0)).slice(0, Math.min(a.limit || 20, 100));
    return all.length ? all.map(fmt).join("\n\n") : "The vault is empty.";
  }
  if (name === "forget") {
    const c = await load();
    if (c.scope !== "write") throw new Error("This agent key is read-only.");
    const r = await http(`/api/v/${c.vault}/entries/${a.id}`, { method: "DELETE", headers: c.auth });
    if (r.status !== 200) throw new Error(r.body.error);
    return "Forgotten.";
  }
  if (name === "vault_info") {
    const c = await load();
    const n = (await memories()).length;
    return `${BRAND} vault ${c.vault}\nagent: ${c.label} (${c.scope})\nmemories: ${n}\nkey version: ${c.ver}\ncrypto: ML-KEM-768 key wrap, AES-256-GCM, ML-DSA-65 signatures\nserver: ${BASE} (ciphertext only)`;
  }
  if (name === "packs_browse") {
    const r = await http("/api/packs" + (a.query ? "?q=" + encodeURIComponent(a.query) : ""));
    const ps = r.body.packs || [];
    return ps.length ? ps.map((p) => `[${p.id}] ${p.title} · ${p.items} memories · ${p.priceUsd} USDG/read · ${p.reads} reads\n${p.about || ""}`).join("\n\n") : "No pack found.";
  }
  if (name === "pack_buy") {
    const { pack, meta, tx, imported } = await buyPack(a.packId, a.import);
    return `Paid ${tx}\n"${meta.title}" · signature ${pack.verified ? "valid ✓" : "INVALID"}${imported ? ` · ${imported} imported` : ""}\n\n` + pack.items.map((i) => "- " + i.text).join("\n");
  }
  throw new Error("unknown tool " + name);
}

// ----- stdio JSON-RPC -----
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // notification
  try {
    if (method === "initialize") {
      const v = params?.protocolVersion || "2025-06-18";
      return send({ jsonrpc: "2.0", id, result: { protocolVersion: v, capabilities: { tools: {} }, serverInfo: { name: BRAND.toLowerCase() + "-memory", version: VERSION },
        instructions: `${BRAND}: the user's sealed long-term memory. Call recall before answering questions about the user or their projects, remember durable facts they share.` } });
    }
    if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    if (method === "tools/call") {
      try {
        const text = await runTool(params.name, params.arguments || {});
        return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } });
      } catch (e) {
        return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "Error: " + (e.message || e) }], isError: true } });
      }
    }
    if (method === "resources/list") return send({ jsonrpc: "2.0", id, result: { resources: [] } });
    if (method === "prompts/list") return send({ jsonrpc: "2.0", id, result: { prompts: [] } });
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
  } catch (e) {
    send({ jsonrpc: "2.0", id, error: { code: -32603, message: String(e.message || e) } });
  }
}
createInterface({ input: process.stdin }).on("line", (l) => { l = l.trim(); if (!l) return; let m; try { m = JSON.parse(l); } catch { return; } handle(m); });
