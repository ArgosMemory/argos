// Memory packs ("editions") sold per read over x402 (USDG on Robinhood Chain).
// Payment goes straight from buyer to the pack owner: the site never holds funds.
import { DurableObject } from "cloudflare:workers";
import { rewrapPack, serverKeys, claimMessage, packDigest, anchorData, reviewMessage } from "../shared/sealed.js";
import { verifyEvm } from "../shared/evmsig.js";
import { verifyUsdgPayment, verifyAnchor, CHAIN_ID, NETWORK, USDG, USDG_DECIMALS } from "./chain.js";


const j = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", ...h } });
const err = (m, s = 400) => j({ error: m }, s);
const PUB = "id, owner, title, about, tags, price, items, created, reads, earned, active, anchor, preview";
const MAX_REDELIVER = 5;

export class Market extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS packs (id TEXT PRIMARY KEY, owner TEXT, title TEXT, about TEXT, tags TEXT, price INTEGER, items INTEGER,
        created INTEGER, ct TEXT, sig TEXT, wrapCt TEXT, wrapBox TEXT, ownerDsaPk TEXT, reads INTEGER DEFAULT 0, earned INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
      CREATE TABLE IF NOT EXISTS payments (tx TEXT PRIMARY KEY, pack TEXT, payer TEXT, amount TEXT, at INTEGER, deliveries INTEGER);
      CREATE TABLE IF NOT EXISTS stats (k TEXT PRIMARY KEY, v INTEGER);
    `);
    try { this.sql.exec("ALTER TABLE packs ADD COLUMN anchor TEXT"); } catch {}
    try { this.sql.exec("ALTER TABLE packs ADD COLUMN preview TEXT"); } catch {}
    this.sql.exec("CREATE TABLE IF NOT EXISTS reviews (pack TEXT, buyer TEXT, tx TEXT, stars INTEGER, text TEXT, at INTEGER, PRIMARY KEY (pack, buyer))");
  }
  bump(k, n = 1) { this.sql.exec("INSERT INTO stats (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = v + ?", k, n, n); }
  pub(r) { return r && { ...r, tags: JSON.parse(r.tags || "[]"), priceUsd: r.price / 10 ** USDG_DECIMALS, earnedUsd: r.earned / 10 ** USDG_DECIMALS }; }
  ratings() { return Object.fromEntries(this.sql.exec("SELECT pack, AVG(stars) AS a, COUNT(*) AS n FROM reviews GROUP BY pack").toArray().map((r) => [r.pack, { rating: Math.round(r.a * 10) / 10, reviews: r.n }])); }

  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    const M = req.method;
    try {
      if (p === "/stats") {
        const s = Object.fromEntries(this.sql.exec("SELECT k, v FROM stats").toArray().map((r) => [r.k, r.v]));
        const live = this.sql.exec("SELECT COUNT(*) AS n FROM packs WHERE active = 1").one().n;
        return j({ ...s, packsLive: live, volumeUsd: (s.volume || 0) / 10 ** USDG_DECIMALS });
      }
      if (p === "/count" && M === "POST") { const b = await req.json(); this.bump(b.k, b.n || 1); return j({ ok: true }); }

      if (p === "/packs" && M === "GET") {
        const q = (url.searchParams.get("q") || "").toLowerCase().trim();
        const owner = (url.searchParams.get("owner") || "").toLowerCase();
        let rows = this.sql.exec(`SELECT ${PUB} FROM packs WHERE active = 1 ${owner ? "AND owner = ?" : ""} ORDER BY reads DESC, created DESC LIMIT 500`, ...(owner ? [owner] : [])).toArray();
        if (q) rows = rows.filter((r) => (r.title + " " + r.about + " " + r.tags).toLowerCase().includes(q));
        const rt = this.ratings();
        return j({ packs: rows.slice(0, 100).map((r) => ({ ...this.pub(r), rating: 0, reviews: 0, ...(rt[r.id] || {}) })) });
      }
      if (p === "/sellers" && M === "GET") {
        const rows = this.sql.exec("SELECT owner, SUM(earned) AS earned, SUM(reads) AS reads, COUNT(*) AS packs FROM packs WHERE active = 1 GROUP BY owner HAVING SUM(reads) > 0 ORDER BY SUM(earned) DESC, SUM(reads) DESC LIMIT 10").toArray();
        const rv = Object.fromEntries(this.sql.exec("SELECT p.owner AS owner, AVG(r.stars) AS a, COUNT(*) AS n FROM reviews r JOIN packs p ON p.id = r.pack WHERE p.active = 1 GROUP BY p.owner").toArray().map((r) => [r.owner, r]));
        return j({ sellers: rows.map((r) => ({ owner: r.owner, packs: r.packs, reads: r.reads, earnedUsd: r.earned / 10 ** USDG_DECIMALS, rating: rv[r.owner] ? Math.round(rv[r.owner].a * 10) / 10 : 0, reviews: rv[r.owner]?.n || 0 })) });
      }
      const rvw = p.match(/^\/packs\/([0-9a-f]{24})\/reviews?$/);
      if (rvw && M === "GET") {
        return j({ reviews: this.sql.exec("SELECT buyer, tx, stars, text, at FROM reviews WHERE pack = ? ORDER BY at DESC LIMIT 50", rvw[1]).toArray() });
      }
      if (rvw && M === "POST") {
        const b = await req.json();
        const tx = String(b.tx || "").toLowerCase(), stars = parseInt(b.stars, 10), text = String(b.text || "").trim().slice(0, 280);
        if (!(stars >= 1 && stars <= 5)) return err("stars must be 1 to 5");
        const pay = this.sql.exec("SELECT payer FROM payments WHERE tx = ? AND pack = ?", tx, rvw[1]).toArray()[0];
        if (!pay) return err("only buyers of this pack can review it", 403);
        const owner = this.sql.exec("SELECT owner FROM packs WHERE id = ?", rvw[1]).toArray()[0]?.owner;
        if (pay.payer === owner) return err("sellers cannot review their own pack", 403);
        if (!verifyEvm(pay.payer, reviewMessage(rvw[1], tx, stars, text), String(b.signature || ""))) return err("signature must come from the wallet that paid", 401);
        this.sql.exec("INSERT OR REPLACE INTO reviews (pack, buyer, tx, stars, text, at) VALUES (?, ?, ?, ?, ?, ?)", rvw[1], pay.payer, tx, stars, text, Date.now());
        return j({ ok: true });
      }
      const one = p.match(/^\/packs\/([0-9a-f]{24})$/);
      if (one && M === "GET") {
        const r = this.sql.exec(`SELECT ${PUB} FROM packs WHERE id = ?`, one[1]).toArray()[0];
        return r ? j({ ...this.pub(r), rating: 0, reviews: 0, ...(this.ratings()[r.id] || {}) }) : err("pack not found", 404);
      }

      // create (owner verified by the router through the vault DO)
      if (p === "/packs" && M === "POST") {
        const owner = (req.headers.get("x-verified-owner") || "").toLowerCase();
        if (!owner) return err("unauthorized", 401);
        const b = await req.json();
        if (!/^[0-9a-f]{24}$/.test(b.id || "")) return err("bad id");
        const title = String(b.title || "").trim().slice(0, 80);
        if (title.length < 3) return err("title too short");
        const price = Math.round(Number(b.priceUsd) * 10 ** USDG_DECIMALS);
        if (!(price >= 10000 && price <= 1000 * 10 ** USDG_DECIMALS)) return err("price must be between 0.01 and 1000 USDG");
        if (typeof b.ct !== "string" || b.ct.length > 512 * 1024 || !b.sig || !b.wrap?.ct || !b.wrap?.box) return err("bad pack");
        const items = Math.max(1, Math.min(5000, parseInt(b.items, 10) || 1));
        const tags = JSON.stringify((b.tags || []).map((t) => String(t).toLowerCase().slice(0, 24)).slice(0, 8));
        if (this.sql.exec("SELECT COUNT(*) AS n FROM packs WHERE owner = ? AND active = 1", owner).one().n >= 100) return err("100 packs max");
        this.sql.exec("INSERT INTO packs (id, owner, title, about, tags, price, items, created, ct, sig, wrapCt, wrapBox, ownerDsaPk, preview) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          b.id, owner, title, String(b.about || "").slice(0, 500), tags, price, items, Date.now(), b.ct, b.sig, b.wrap.ct, b.wrap.box, req.headers.get("x-owner-dsapk"), String(b.preview || "").trim().slice(0, 600) || null);
        this.bump("packs");
        return j({ ok: true, id: b.id });
      }
      const an = p.match(/^\/packs\/([0-9a-f]{24})\/anchor$/);
      if (an && M === "POST") {
        const owner = (req.headers.get("x-verified-owner") || "").toLowerCase();
        const r = this.sql.exec("SELECT owner, ct, sig, anchor FROM packs WHERE id = ?", an[1]).toArray()[0];
        if (!r || r.owner !== owner) return err("not your pack", 403);
        if (r.anchor) return j({ ok: true, anchor: r.anchor });
        const tx = String((await req.json()).tx || "").toLowerCase();
        try { await verifyAnchor(this.env, tx, owner, anchorData(an[1], packDigest(r.ct, r.sig))); } catch (e) { return err(String(e.message || e)); }
        this.sql.exec("UPDATE packs SET anchor = ? WHERE id = ?", tx, an[1]);
        return j({ ok: true, anchor: tx });
      }
      if (one && M === "DELETE") {
        const owner = (req.headers.get("x-verified-owner") || "").toLowerCase();
        const r = this.sql.exec("SELECT owner FROM packs WHERE id = ?", one[1]).toArray()[0];
        if (!r || r.owner !== owner) return err("not your pack", 403);
        this.sql.exec("UPDATE packs SET active = 0 WHERE id = ?", one[1]);
        return j({ ok: true });
      }

      // x402 resource
      const x = p.match(/^\/x402\/([0-9a-f]{24})$/);
      if (x && M === "GET") {
        const pk = this.sql.exec("SELECT * FROM packs WHERE id = ?", x[1]).toArray()[0];
        if (!pk || !pk.active) return err("pack not found", 404);
        const resource = req.headers.get("x-resource");
        const requirements = {
          scheme: "exact-tx", network: NETWORK, chainId: CHAIN_ID, maxAmountRequired: String(pk.price), resource,
          description: `Memory pack "${pk.title}" (${pk.items} memories), one read`, mimeType: "application/json",
          payTo: pk.owner, maxTimeoutSeconds: 86400, asset: USDG,
          extra: { name: "USDG", decimals: USDG_DECIMALS, howTo: "Send the USDG transfer to payTo from your wallet on Robinhood Chain (chain 4663), then retry with X-Buyer-Key = your ML-KEM-768 public key (base64url) and X-PAYMENT = base64(JSON {x402Version:1,scheme:'exact-tx',network:'robinhood-chain',payload:{txHash,signature}}), signature = personal_sign by the paying wallet of claimMessage.", claimMessage: "x402 memory pack <packId>\\ntx: <txHash lowercase>\\nkey: <sha256 hex of X-Buyer-Key string>" },
        };
        const pay402 = (error) => j({ x402Version: 1, error, accepts: [requirements] }, 402);
        const xp = req.headers.get("x-payment");
        const buyerKey = req.headers.get("x-buyer-key") || "";
        if (!xp) return pay402("X-PAYMENT header is required");
        if (buyerKey.length < 1500) return err("X-Buyer-Key (ML-KEM-768 public key) is required");
        let txHash, signature;
        try { ({ txHash, signature } = JSON.parse(atob(xp)).payload); } catch { return pay402("bad X-PAYMENT"); }
        txHash = String(txHash || "").toLowerCase();
        const signedBy = (who) => verifyEvm(who, claimMessage(pk.id, txHash, buyerKey), signature);

        const prev = this.sql.exec("SELECT * FROM payments WHERE tx = ?", txHash).toArray()[0];
        let payer;
        if (prev) {
          if (prev.pack !== pk.id) return pay402("this payment was used for another pack");
          if (prev.deliveries >= MAX_REDELIVER) return pay402("payment already used");
          if (!signedBy(prev.payer)) return pay402("signature must come from the payer wallet");
          this.sql.exec("UPDATE payments SET deliveries = deliveries + 1 WHERE tx = ?", txHash);
          payer = prev.payer;
        } else {
          let v;
          try { v = await verifyUsdgPayment(this.env, txHash, pk.owner, pk.price); } catch (e) { return pay402(String(e.message || e)); }
          if (!signedBy(v.payer)) return pay402("signature must come from the payer wallet");
          // re-check after the await: input gates keep this atomic per tx hash
          if (this.sql.exec("SELECT tx FROM payments WHERE tx = ?", txHash).toArray()[0]) return pay402("payment already used");
          this.ctx.storage.transactionSync(() => {
            this.sql.exec("INSERT INTO payments (tx, pack, payer, amount, at, deliveries) VALUES (?, ?, ?, ?, ?, 1)", txHash, pk.id, v.payer, v.amount, Date.now());
            this.sql.exec("UPDATE packs SET reads = reads + 1, earned = earned + ? WHERE id = ?", Number(v.amount), pk.id);
            this.bump("reads"); this.bump("volume", Number(v.amount));
          });
          payer = v.payer;
        }
        const server = serverKeys(this.env.SEAL_SEED);
        let wrap;
        try { wrap = rewrapPack({ ct: pk.wrapCt, box: pk.wrapBox }, server.kemSk, buyerKey); } catch { return err("bad X-Buyer-Key"); }
        const settle = btoa(JSON.stringify({ success: true, transaction: txHash, network: NETWORK, payer }));
        return j({ id: pk.id, owner: pk.owner, title: pk.title, items: pk.items, ct: pk.ct, sig: pk.sig, ownerDsaPk: pk.ownerDsaPk, wrap }, 200,
          { "x-payment-response": settle, "access-control-expose-headers": "x-payment-response" });
      }
      return err("not found", 404);
    } catch (e) {
      return err(String(e.message || e), 500);
    }
  }
}
