import { initMessage, serverKeys } from "../shared/sealed.js";
import { isEvmAddr, verifyEvm } from "../shared/evmsig.js";
import { rpcUrl, CHAIN_ID, NETWORK, USDG, EXPLORER } from "./chain.js";
export { Vault } from "./vault.js";
export { Market } from "./market.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, x-payment, x-buyer-key, x-vault",
  "access-control-expose-headers": "x-payment-response",
};
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", ...CORS } });
const bad = (m, s = 400) => json({ error: m }, s);
const withCors = (r) => { const h = new Headers(r.headers); for (const [k, v] of Object.entries(CORS)) h.set(k, v); return new Response(r.body, { status: r.status, headers: h }); };

const RPC_ALLOW = new Set(["eth_call", "eth_estimateGas", "eth_getBalance", "eth_blockNumber", "eth_getTransactionReceipt", "eth_gasPrice", "eth_chainId",
  "eth_getCode", "eth_maxPriorityFeePerGas", "eth_feeHistory", "eth_getTransactionCount", "eth_getTransactionByHash", "eth_getBlockByNumber", "net_version", "eth_sendRawTransaction"]);

const vaultStub = (env, addr) => env.VAULT.get(env.VAULT.idFromName(addr.toLowerCase()));
const market = (env) => env.MARKET.get(env.MARKET.idFromName("market"));
const call = (stub, path, req, extra = {}) => {
  const h = new Headers(req.headers);
  for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return stub.fetch(new Request("https://do" + path, { method: req.method, headers: h, body: ["GET", "HEAD"].includes(req.method) ? undefined : req.body }));
};
const isAddr = isEvmAddr;

async function api(req, env, url) {
  const p = url.pathname;
  const brand = env.BRAND || "Sealed";

  if (p === "/api/status") {
    const stats = await (await market(env).fetch("https://do/stats")).json();
    return json({ ok: true, brand, chainId: CHAIN_ID, network: NETWORK, usdg: USDG, explorer: EXPLORER, rpc: env.RPC_URL ? "private" : "public", seal: !!env.SEAL_SEED, stats });
  }
  if (p === "/api/seal") {
    if (!env.SEAL_SEED) return bad("server key not configured", 503);
    return json({ kemPk: serverKeys(env.SEAL_SEED).kemPk, alg: "ML-KEM-768" });
  }

  if (p === "/api/rpc" && req.method === "POST") {
    const b = await req.json();
    const one = async (q) => {
      if (!RPC_ALLOW.has(q.method)) return { jsonrpc: "2.0", id: q.id, error: { code: -32601, message: "method not allowed" } };
      const r = await fetch(rpcUrl(env), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: q.id, method: q.method, params: q.params }) });
      return r.json();
    };
    return json(Array.isArray(b) ? await Promise.all(b.slice(0, 20).map(one)) : await one(b));
  }

  // ----- vaults -----
  const v = p.match(/^\/api\/v\/(0x[0-9a-fA-F]{40})(\/.*)$/);
  if (v) {
    const addr = v[1].toLowerCase();
    const stub = vaultStub(env, addr);
    if (v[2] === "/init" && req.method === "POST") {
      const b = await req.json();
      const ts = parseInt(b.ts, 10);
      if (!ts || Math.abs(Date.now() - ts) > 10 * 60 * 1000) return bad("signature expired, sign again");
      const msg = initMessage(brand, addr, b.authHash, b.kemPk, ts);
      if (!verifyEvm(addr, msg, b.signature)) return bad("signature does not match wallet", 403);
      const r = await stub.fetch(new Request("https://do/init", { method: "POST", headers: { "x-verified": "1", "x-vault": addr, "content-type": "application/json" }, body: JSON.stringify(b) }));
      if (r.ok) await market(env).fetch("https://do/count", { method: "POST", body: JSON.stringify({ k: "vaults" }) });
      return withCors(r);
    }
    const r = await call(stub, v[2] + url.search, req, { "x-vault": addr });
    if (r.ok && req.method === "POST" && v[2] === "/entries") {
      const c = await r.clone().json();
      await market(env).fetch("https://do/count", { method: "POST", body: JSON.stringify({ k: "memories", n: c.ids?.length || 1 }) });
    }
    if (r.ok && req.method === "POST" && v[2] === "/grants") await market(env).fetch("https://do/count", { method: "POST", body: JSON.stringify({ k: "agents" }) });
    return withCors(r);
  }

  // ----- packs + x402 -----
  if (p === "/api/packs" && req.method === "GET") return withCors(await market(env).fetch("https://do/packs" + url.search));
  const pk = p.match(/^\/api\/packs\/([0-9a-f]{24})$/);
  if (pk && req.method === "GET") return withCors(await market(env).fetch("https://do/packs/" + pk[1]));
  if (p === "/api/sellers" && req.method === "GET") return withCors(await market(env).fetch("https://do/sellers"));
  const pr = p.match(/^\/api\/packs\/([0-9a-f]{24})\/reviews?$/);
  if (pr && (req.method === "GET" || req.method === "POST")) return withCors(await call(market(env), "/packs/" + pr[1] + "/reviews", req));
  const pa = p.match(/^\/api\/packs\/([0-9a-f]{24})\/anchor$/);
  if ((p === "/api/packs" && req.method === "POST") || (pk && req.method === "DELETE") || (pa && req.method === "POST")) {
    const owner = (req.headers.get("x-vault") || "").toLowerCase();
    if (!isAddr(owner)) return bad("X-Vault header required", 401);
    const stub = vaultStub(env, owner);
    const who = await call(stub, "/whoami", new Request(req.url, { headers: req.headers }));
    if (!who.ok || (await who.json()).role !== "owner") return bad("owner key required", 401);
    const keys = await (await stub.fetch("https://do/keys")).json();
    return withCors(await call(market(env), pa ? "/packs/" + pa[1] + "/anchor" : pk ? "/packs/" + pk[1] : "/packs", req, { "x-verified-owner": owner, "x-owner-dsapk": keys.dsaPk }));
  }
  const x = p.match(/^\/api\/x402\/packs\/([0-9a-f]{24})$/);
  if (x) return withCors(await call(market(env), "/x402/" + x[1], req, { "x-resource": url.origin + p }));

  return null;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      try { return (await api(req, env, url)) || bad("not found", 404); }
      catch (e) { return bad(String(e.message || e), 500); }
    }
    return env.ASSETS.fetch(req);
  },
};
