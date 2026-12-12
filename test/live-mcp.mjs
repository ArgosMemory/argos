// Live check of the published MCP server against the real site.
// usage: VAULT_KEY='...' node test/live-mcp.mjs
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

if (!process.env.VAULT_KEY) { console.log("VAULT_KEY missing"); process.exit(1); }
const srv = spawn(process.execPath, ["public/mcp/server.mjs"], { env: process.env, stdio: ["pipe", "pipe", "inherit"] });
const wait = new Map(); let n = 0;
createInterface({ input: srv.stdout }).on("line", (l) => { try { const m = JSON.parse(l); wait.get(m.id)?.(m); } catch {} });
const call = (method, params) => new Promise((res) => { const id = ++n; wait.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
const tool = async (name, args = {}) => { const r = await call("tools/call", { name, arguments: args }); const t = r.result?.content?.[0]?.text || JSON.stringify(r.error); return { ok: !r.result?.isError && !r.error, t }; };

let pass = 0, fail = 0;
const check = (label, r) => { r.ok ? pass++ : fail++; console.log((r.ok ? "OK   " : "FAIL ") + label + "\n     " + r.t.split("\n").slice(0, 4).join("\n     ")); };

await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live-test", version: "1" } });
const info = await tool("vault_info"); check("vault_info", info);
check("recall test", await tool("recall", { query: "test" }));
if (/write/i.test(info.t)) {
  check("remember", await tool("remember", { text: "agent live test " + new Date().toISOString(), tags: ["test"] }));
  check("recent", await tool("recent", { limit: 3 }));
}
console.log(`\n${pass} ok, ${fail} fail`);
srv.kill(); process.exit(fail ? 1 : 0);
