// End-to-end: owner vault, agents over MCP, revoke + rotation, packs over x402 (mock chain).
import { spawn } from "node:child_process";
import { Wallet, JsonRpcProvider } from "ethers";
import { start, usdgBalance } from "./mockrpc.mjs";
import { createClient, S } from "../shared/client.js";
const provider = new JsonRpcProvider("http://127.0.0.1:8899", 4663, { staticNetwork: true, batchMaxCount: 1 });
const evmWallet = (w = Wallet.createRandom().connect(provider)) => ({ w, address: w.address.toLowerCase(), secret: w.privateKey,
  signMessage: (t) => w.signMessage(t),
  sendTransaction: async ({ to, data }) => (await w.sendTransaction({ to, data, chainId: 4663 })).hash });

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const BRAND = "ARGOS";
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("  FAIL " + m); } };
const rejects = async (p, re, m) => { try { await p; ok(false, m + " (no error)"); } catch (e) { ok(re.test(e.message), m + " -> " + e.message); } };

function mcp(env) {
  const p = spawn("node", ["public/mcp/server.mjs"], { env: { ...process.env, VAULT_URL: BASE, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  let buf = ""; const wait = new Map(); let id = 0;
  p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); const m = JSON.parse(l); wait.get(m.id)?.(m); } });
  const rq = (method, params) => new Promise((r) => { const n = ++id; wait.set(n, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  return { rq, tool: async (name, args) => { const r = await rq("tools/call", { name, arguments: args }); return { text: r.result.content[0].text, err: !!r.result.isError }; }, kill: () => p.kill() };
}

const mock = await start(8899);
const ownerW = evmWallet();
const buyerW = evmWallet();

console.log("status");
const st = await (await fetch(BASE + "/api/status")).json();
ok(st.ok && st.seal && st.network === "robinhood-chain" && st.chainId === 4663, "status " + JSON.stringify(st.stats));

console.log("owner vault");
const owner = createClient({ base: BASE, brand: BRAND, wallet: ownerW });
await owner.unlock();
ok(owner.state.ver === 1, "vault created v1");
const id1 = await owner.remember("The team ships every week and deploys from a Linux box", ["workflow"]);
await owner.remember("Prefers very short answers", ["style"]);
let mem = await owner.memories();
ok(mem.length === 2 && mem.every((m) => m.verified), "2 memories decrypted + ML-DSA verified");
const raw = await (await fetch(`${BASE}/api/v/${owner.address}/entries`, { headers: { authorization: "Owner " + "x".repeat(43) } })).status;
ok(raw === 401, "wrong owner token -> 401");
const pubEntries = await fetch(`${BASE}/api/v/${owner.address}/entries`);
ok(pubEntries.status === 401, "no auth -> 401");

console.log("same wallet, new session");
const owner2 = createClient({ base: BASE, brand: BRAND, wallet: ownerW });
await owner2.unlock();
ok((await owner2.memories()).length === 2, "deterministic keys reopen the vault");
const other = createClient({ base: BASE, brand: BRAND, wallet: { address: ownerW.address, signMessage: (m) => evmWallet().signMessage(m) } });
await rejects(other.unlock(), /signed differently|signature/, "foreign signature cannot open vault");

console.log("agents over MCP");
const wAgent = await owner.createAgent({ label: "claude-desktop", scope: "write" });
const rAgent = await owner.createAgent({ label: "cursor", scope: "read" });
const a = mcp({ VAULT_KEY: wAgent.key });
const init = await a.rq("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
ok(init.result.serverInfo.name === "argos-memory", "MCP initialize");
const tl = await a.rq("tools/list", {});
ok(tl.result.tools.length === 9, "9 tools");
let r = await a.tool("recall", { query: "deploy linux" });
ok(!r.err && r.text.includes("Linux") && r.text.includes("signed ✓"), "agent recall decrypts owner memory");
r = await a.tool("remember", { text: "Next chain to target is Robinhood Chain", tags: ["chain"] });
ok(!r.err && r.text.includes("Saved"), "agent remember");
mem = await owner.memories();
const am = mem.find((m) => m.text.includes("Next chain"));
ok(am && am.verified && am.by === wAgent.id, "owner sees agent memory, signed by agent key");
const b = mcp({ VAULT_KEY: rAgent.key });
r = await b.tool("remember", { text: "should fail" });
ok(r.err && /read-only/.test(r.text), "read-only agent cannot write");
r = await b.tool("recall", { query: "chain" });
ok(r.text.includes("Robinhood"), "read agent recall");
r = await a.tool("vault_info", {});
ok(r.text.includes("memories: 3") && r.text.includes("ML-KEM-768"), "vault_info");
r = await a.tool("forget", { id: id1 });
ok(!r.err, "agent forget");
ok((await owner.memories()).length === 2, "forgotten on owner side");

console.log("revoke + rotation");
const logBefore = (await owner.log()).log.length;
ok(logBefore > 3, "access log has " + logBefore + " events");
const v2 = await owner.revokeAgent(wAgent.id);
ok(v2 === 2, "data key rotated to v2");
r = await a.tool("recall", { query: "chain" });
ok(r.err && /revoked/.test(r.text), "revoked agent blocked: " + r.text);
r = await b.tool("recall", { query: "chain" });
ok(!r.err && r.text.includes("Robinhood"), "remaining agent follows rotation");
mem = await owner.memories();
ok(mem.length === 2 && mem.every((m) => m.verified), "owner memories intact after rotation");
a.kill();

console.log("packs over x402");
const packId = await owner.publishPack({ title: "Launch playbook", about: "how I ship", tags: ["crypto"], priceUsd: 0.05, memoryIds: mem.map((m) => m.id) });
const list = await owner.packs("launch");
ok(list.packs.find((p) => p.id === packId)?.priceUsd === 0.05, "pack listed at 0.05 USDG");
const r402 = await fetch(`${BASE}/api/x402/packs/${packId}`);
const j402 = await r402.json();
ok(r402.status === 402 && j402.x402Version === 1 && j402.accepts[0].payTo === owner.address && j402.accepts[0].maxAmountRequired === "50000" && j402.accepts[0].network === "robinhood-chain", "402 with payment requirements");

// buyer: own vault + write agent + wallet, buys via MCP and imports
const buyer = createClient({ base: BASE, brand: BRAND, wallet: buyerW });
await buyer.unlock();
const bk = await buyer.createAgent({ label: "buyer-bot", scope: "write" });
const sellerBefore = usdgBalance(ownerW.address);
const c = mcp({ VAULT_KEY: bk.key, AGENT_WALLET_KEY: buyerW.secret });
r = await c.tool("packs_browse", { query: "playbook" });
ok(r.text.includes(packId), "agent browses packs");
r = await c.tool("pack_buy", { packId, import: true });
ok(!r.err && r.text.includes("valid ✓") && r.text.includes("Robinhood"), "agent paid x402 + decrypted: " + r.text.split("\n")[0]);
const tx = r.text.match(/Paid (0x[0-9a-f]{64})/i)[1];
ok(usdgBalance(ownerW.address) - sellerBefore === 50000n, "seller received 0.05 USDG on chain");
ok((await buyer.memories()).length === 2, "pack imported into buyer vault");

// replay attacks
const thief = evmWallet();
const tk = S.newKemPair();
const sigT = await thief.signMessage(S.claimMessage(packId, tx, tk.kemPk));
const steal = await fetch(`${BASE}/api/x402/packs/${packId}`, { headers: { "x-buyer-key": tk.kemPk, "x-payment": btoa(JSON.stringify({ x402Version: 1, payload: { txHash: tx, signature: sigT } })) } });
ok(steal.status === 402, "public tx hash cannot be redeemed by someone else: " + (await steal.json()).error);
const bk2 = S.newKemPair();
const sigB = await buyerW.signMessage(S.claimMessage(packId, tx, bk2.kemPk));
const again = await fetch(`${BASE}/api/x402/packs/${packId}`, { headers: { "x-buyer-key": bk2.kemPk, "x-payment": btoa(JSON.stringify({ x402Version: 1, payload: { txHash: tx, signature: sigB } })) } });
ok(again.status === 200 && S.openPack(await again.json(), bk2.kemSk).items.length === 2, "payer can re-download (network retry)");
const pack2 = await owner.publishPack({ title: "Other pack", priceUsd: 0.01, memoryIds: [mem[0].id] });
const sigX = await buyerW.signMessage(S.claimMessage(pack2, tx, bk2.kemPk));
const cross = await fetch(`${BASE}/api/x402/packs/${pack2}`, { headers: { "x-buyer-key": bk2.kemPk, "x-payment": btoa(JSON.stringify({ x402Version: 1, payload: { txHash: tx, signature: sigX } })) } });
ok(cross.status === 402, "payment cannot unlock another pack");

// browser-side buy (client SDK, same code as the site)
const buyer2W = evmWallet();
const b2 = createClient({ base: BASE, brand: BRAND, wallet: buyer2W });
const got = await b2.buyPack(pack2);
ok(got.verified && got.items.length === 1, "site SDK buy (no vault) works");

const p1 = (await owner.myPacks()).packs.find((p) => p.id === packId);
ok(p1.reads === 1 && p1.earnedUsd === 0.05, "pack stats: 1 read, 0.05 earned");
const stats = await (await fetch(BASE + "/api/status")).json();
ok(stats.stats.vaults >= 2 && stats.stats.reads >= 2, "global stats " + JSON.stringify(stats.stats));
await owner.unpublishPack(pack2);
ok(!(await owner.packs()).packs.some((p) => p.id === pack2), "unpublish");

console.log("wipe");
await buyer.wipe();
ok((await (await fetch(`${BASE}/api/v/${buyerW.address}/exists`)).json()).exists === false, "vault wiped");

b.kill(); c.kill(); mock.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
