// V4: semantic recall (local embeddings, sealed vectors), pin, TTL with server-side deletion, vault restore.
import { spawn } from "node:child_process";
import { Wallet } from "ethers";
import { createClient } from "../shared/client.js";
import { loadEmbedder } from "../shared/embed.js";
import { unpackVec } from "../shared/vec.js";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("  FAIL " + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wallet = () => { const w = Wallet.createRandom(); return { address: w.address.toLowerCase(), signMessage: (t) => w.signMessage(t), sendTransaction: async () => { throw new Error("no chain"); } }; };

function mcp(env) {
  const p = spawn("node", ["public/mcp/server.mjs"], { env: { ...process.env, VAULT_URL: BASE, ARGOS_CACHE: "/tmp/argos-cache", ...env }, stdio: ["pipe", "pipe", "inherit"] });
  let buf = ""; const wait = new Map(); let id = 0;
  p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); const m = JSON.parse(l); wait.get(m.id)?.(m); } });
  const rq = (method, params) => new Promise((r) => { const n = ++id; wait.set(n, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  return { rq, tool: async (name, args) => { const r = await rq("tools/call", { name, arguments: args }); return { text: r.result.content[0].text, err: !!r.result.isError }; }, kill: () => p.kill() };
}
const fetchFile = async (_n, path) => new Uint8Array(await (await fetch(BASE + path)).arrayBuffer());

console.log("embedding engine");
let t = Date.now();
const emb = await loadEmbedder(fetchFile);
ok(true, "model loaded from the site, SHA-256 pins match (" + (Date.now() - t) + " ms)");
let bad = false;
try { await loadEmbedder(async (n, p) => { const b = await fetchFile(n, p); if (n === "tokenizer") b[10] ^= 1; return b; }); } catch (e) { bad = /SHA-256/.test(e.message); }
ok(bad, "tampered model file refused");

console.log("owner: semantic recall");
const owner = createClient({ base: BASE, brand: "ARGOS", wallet: wallet() });
owner.setEmbedder(() => Promise.resolve(emb));
await owner.unlock();
await owner.remember("The monthly budget for the Lisbon trip is 2000 euros", ["travel"]);
await owner.remember("Allergic to peanuts, never suggest satay", ["health"], { pin: true });
await owner.remember("Main stack: Cloudflare Workers, Durable Objects and SQLite", ["tech"]);
await owner.remember("Standup with the team every Monday at 10", ["work"]);
let mem = await owner.memories();
ok(mem.length === 4 && mem.every((m) => m.verified && typeof m.vec === "string" && m.vec.length === 512), "vectors sealed inside each memory (int8, 384 dims)");
const raw = await (await fetch(`${BASE}/api/v/${owner.address}/entries`, { headers: { authorization: "Owner " + "x".repeat(43) } })).status;
ok(raw === 401, "ciphertext still behind auth");
let r = await owner.recall("how much money can I spend on vacation");
ok(r.semantic && r.hits[0]?.text.includes("2000 euros"), "meaning, not keywords: vacation money -> " + r.hits[0]?.text);
r = await owner.recall("what food is dangerous for me");
ok(r.hits[0]?.text.includes("peanuts"), "food danger -> " + r.hits[0]?.text);
r = await owner.recall("which database do we use");
ok(r.hits[0]?.text.includes("SQLite"), "database -> " + r.hits[0]?.text);
const q = unpackVec(mem[0].vec);
ok(Math.abs(q.reduce((s, x) => s + x * x, 0) - 1) < 1e-3, "unpacked vector is unit length");

console.log("pin + TTL");
const temp = await owner.remember("Hotel door code is 4471 until checkout", ["travel"], { ttlDays: 2.5 / 86400 });
mem = await owner.memories();
ok(mem.find((m) => m.id === temp)?.exp > Date.now(), "temporary memory has an expiry");
await sleep(3500);
mem = await owner.memories();
ok(!mem.find((m) => m.id === temp), "expired memory gone");
const log = (await owner.log()).log;
ok(log.some((l) => l.action === "expire" && l.ref.includes(temp)), "server deleted the ciphertext (log: expire)");
const anyId = mem.find((m) => m.text.includes("Standup")).id;
await owner.update(anyId, { pin: true });
mem = await owner.memories();
ok(mem.find((m) => m.id === anyId).pin && mem.find((m) => m.id === anyId).verified, "pinned, re-sealed and re-signed");
await owner.update(anyId, { pin: false });
ok(!(await owner.memories()).find((m) => m.id === anyId).pin, "unpinned");

console.log("MCP agent");
const ag = await owner.createAgent({ label: "claude", scope: "write" });
const a = mcp({ VAULT_KEY: ag.key });
await a.rq("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
const tl = await a.rq("tools/list", {});
ok(["recall", "remember", "recent", "pin", "expire", "forget"].every((n) => tl.result.tools.some((x) => x.name === n)), "tools: " + tl.result.tools.map((x) => x.name).join(","));
t = Date.now();
let x = await a.tool("recall", { query: "where am I travelling and what can I spend" });
ok(!x.err && !x.text.startsWith("(keyword") && /Lisbon/.test(x.text.split("\n\n")[0]), "MCP semantic recall (" + (Date.now() - t) + " ms, model downloaded + cached)");
x = await a.tool("remember", { text: "The user's dog is called Pixel", tags: ["family"], pin: true });
ok(!x.err && /id [0-9a-f]{24}/.test(x.text), "agent remembers (pinned)");
const pid = x.text.match(/id ([0-9a-f]{24})/)[1];
x = await a.tool("recall", { query: "pet name" });
ok(/Pixel/.test(x.text.split("\n\n")[0]) && /pinned/.test(x.text), "pet name -> Pixel, pinned");
x = await a.tool("remember", { text: "Wifi password at the coworking is temporary", ttl_days: 3 / 86400 });
ok(!x.err, "agent saves a self-destructing memory");
x = await a.tool("expire", { id: pid, ttl_days: 30 });
ok(!x.err && /Expires/.test(x.text), "expire tool: " + x.text);
x = await a.tool("recent", { limit: 3 });
ok(/pinned/.test(x.text.split("\n\n")[0]), "recent: pinned first");
await sleep(4000);
x = await a.tool("recall", { query: "wifi password coworking" });
ok(!/Wifi password/.test(x.text), "agent's temporary memory expired");
a.kill();
const cold = mcp({ VAULT_KEY: ag.key });
await cold.rq("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
t = Date.now();
x = await cold.tool("recall", { query: "allergy" });
ok(/peanuts/.test(x.text.split("\n\n")[0]), "new process uses the disk cache (" + (Date.now() - t) + " ms)");
cold.kill();

console.log("restore");
const exported = (await owner.memories()).map((m) => ({ text: m.text, tags: m.tags, pin: m.pin, exp: m.exp, ts: m.ts }));
const fresh = createClient({ base: BASE, brand: "ARGOS", wallet: wallet() });
fresh.setEmbedder(() => Promise.resolve(emb));
await fresh.unlock();
const n = await fresh.importMany([...exported, { text: "dead", exp: Date.now() - 1000 }]);
const back = await fresh.memories();
ok(n === exported.length && back.length === exported.length && back.every((m) => m.verified && m.vec), "restored " + n + " memories into a new vault, re-sealed + re-signed, expired skipped");
ok(back.some((m) => m.pin) && back.some((m) => m.exp), "pins and expiries kept");
r = await fresh.recall("my pet");
ok(/Pixel/.test(r.hits[0]?.text), "semantic recall works after restore");

console.log("rotation keeps V4 fields");
await owner.revokeAgent(ag.id);
mem = await owner.memories();
ok(mem.every((m) => m.vec) && mem.some((m) => m.pin) && mem.some((m) => m.exp), "vectors, pins and expiries survive key rotation");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
