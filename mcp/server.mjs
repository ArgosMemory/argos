// __BRAND__ MCP server: sealed, post-quantum memory for any AI agent.
// Decryption and semantic search happen here, on the agent's machine. The server only sees ciphertext.
// env: VAULT_KEY (from the site), VAULT_URL (optional), AGENT_WALLET_KEY (optional, to buy packs over x402)
import { createInterface } from "node:readline";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Wallet, JsonRpcProvider } from "ethers";
import { createClient, createKeyClient } from "../shared/client.js";
import { loadEmbedder, MODEL_FILES } from "../shared/embed.js";

const BRAND = "__BRAND__";
const BASE = (process.env.VAULT_URL || "__URL__").replace(/\/$/, "");
const VERSION = "4.0.0";

async function http(path, opt = {}) {
  const r = await fetch(BASE + path, opt);
  const t = await r.text();
  let b; try { b = JSON.parse(t); } catch { b = { error: t.slice(0, 200) }; }
  return { status: r.status, body: b, headers: r.headers };
}

// embedding model: downloaded once from the ARGOS site, pinned by SHA-256, cached on this machine
const CACHE = join(process.env.ARGOS_CACHE || join(homedir(), ".cache", BRAND.toLowerCase()), "models");
async function getFile(name, path) {
  const f = join(CACHE, MODEL_FILES[name].sha256 + "-" + path.split("/").pop());
  try { return new Uint8Array(readFileSync(f)); } catch {}
  const r = await fetch(BASE + path);
  if (!r.ok) throw new Error("model download failed: HTTP " + r.status);
  const b = new Uint8Array(await r.arrayBuffer());
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(f, b);
  return b;
}
let semanticError = null;
const embedder = () => loadEmbedder(getFile).catch((e) => { semanticError = e.message; throw e; });

let kc = null;
function client() {
  if (!process.env.VAULT_KEY) throw new Error(`VAULT_KEY is not set. Create an agent key on ${BASE} and put it in the MCP config.`);
  if (!kc) { kc = createKeyClient({ base: BASE, key: process.env.VAULT_KEY }); if (process.env.ARGOS_SEMANTIC !== "0") kc.setEmbedder(embedder); }
  return kc;
}

const day = (t) => new Date(t || 0).toISOString().slice(0, 10);
const fmt = (m) => `[${m.id}] ${day(m.ts)} · ${m.author || m.by}${m.verified ? " · signed ✓" : " · UNVERIFIED"}${m.pin ? " · pinned" : ""}${m.exp ? " · expires " + day(m.exp) : ""}${m.tags?.length ? " · #" + m.tags.join(" #") : ""}${m.score != null ? " · score " + m.score : ""}\n${m.text}`;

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
  const buyer = createClient({ base: BASE, brand: BRAND, wallet: agentWallet() });
  const pack = await buyer.buyPack(packId);
  let imported = 0;
  if (importIt) for (const it of pack.items) { await client().remember(it.text, [...(it.tags || []), "pack:" + packId]); imported++; }
  return { pack, tx: pack.tx, imported };
}

// ----- MCP tools -----
const TOOLS = [
  { name: "recall", description: `Search this user's sealed ${BRAND} memory by meaning (local semantic search, post-quantum encrypted, decrypted on this machine). Use it before answering anything personal or project related. Ask in natural language.`,
    inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" }, tag: { type: "string" } }, required: ["query"] } },
  { name: "remember", description: "Save a durable fact, preference or decision into the sealed memory. Encrypted and ML-DSA-65 signed before it leaves this machine. Set pin for core facts, ttl_days for temporary ones (deleted by the server when they expire).",
    inputSchema: { type: "object", properties: { text: { type: "string" }, tags: { type: "array", items: { type: "string" } }, pin: { type: "boolean" }, ttl_days: { type: "number" } }, required: ["text"] } },
  { name: "recent", description: "List the most recent memories (pinned ones first).", inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
  { name: "pin", description: "Pin or unpin a memory: pinned memories rank first in recall and recent.", inputSchema: { type: "object", properties: { id: { type: "string" }, pinned: { type: "boolean" } }, required: ["id"] } },
  { name: "expire", description: "Give a memory a lifetime in days (0 = keep forever). When it expires the server deletes the ciphertext.", inputSchema: { type: "object", properties: { id: { type: "string" }, ttl_days: { type: "number" } }, required: ["id", "ttl_days"] } },
  { name: "forget", description: "Delete one memory by id.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "vault_info", description: "Show the vault, this agent's access level and the crypto in use.", inputSchema: { type: "object", properties: {} } },
  { name: "packs_browse", description: "Browse memory packs other people sell per read (x402, paid in USDG on Robinhood Chain).", inputSchema: { type: "object", properties: { query: { type: "string" } } } },
  { name: "pack_buy", description: "Pay one read of a memory pack over x402 with this agent's wallet on Robinhood Chain, decrypt it locally, optionally import it into the vault. Costs real USDG: only call when the user asked for it.",
    inputSchema: { type: "object", properties: { packId: { type: "string" }, import: { type: "boolean", description: "Save the pack into the vault (needs a write key)" } }, required: ["packId"] } },
];

async function runTool(name, a = {}) {
  const c = client();
  if (name === "recall") {
    const r = await c.recall(a.query, { limit: Math.min(a.limit || 8, 50), tag: a.tag });
    const head = r.semantic ? "" : `(keyword search${semanticError ? ": semantic model unavailable, " + semanticError : ""})\n\n`;
    return r.hits.length ? head + r.hits.map(fmt).join("\n\n") : "No matching memory.";
  }
  if (name === "remember") {
    const ttl = Number(a.ttl_days) || 0;
    return "Saved, sealed and signed. id " + (await c.remember(a.text, (a.tags || []).map(String).slice(0, 8), { pin: !!a.pin, ttlDays: ttl > 0 ? ttl : 0 }));
  }
  if (name === "recent") {
    const all = (await c.memories()).sort((x, y) => (y.pin ? 1 : 0) - (x.pin ? 1 : 0) || (y.ts || 0) - (x.ts || 0)).slice(0, Math.min(a.limit || 20, 100));
    return all.length ? all.map(fmt).join("\n\n") : "The vault is empty.";
  }
  if (name === "pin") { await c.update(a.id, { pin: a.pinned !== false }); return a.pinned === false ? "Unpinned." : "Pinned."; }
  if (name === "expire") {
    const d = Number(a.ttl_days) || 0;
    await c.update(a.id, d > 0 ? { ttlDays: d } : { expiresAt: 0 });
    return d > 0 ? `Expires ${day(Date.now() + d * 864e5)}. The server deletes it then.` : "Kept forever.";
  }
  if (name === "forget") {
    if (!c.state) await c.unlock();
    if (c.state.scope !== "write") throw new Error("This agent key is read-only.");
    await c.forget(a.id);
    return "Forgotten.";
  }
  if (name === "vault_info") {
    const st = c.state || (await c.unlock());
    const n = (await c.memories()).length;
    return `${BRAND} vault ${st.address}\nagent: ${st.label} (${st.scope})\nmemories: ${n}\nkey version: ${st.ver}\ncrypto: ML-KEM-768 key wrap, AES-256-GCM, ML-DSA-65 signatures\nrecall: semantic (all-MiniLM-L6-v2, local, vectors sealed) + keywords\nserver: ${BASE} (ciphertext only)`;
  }
  if (name === "packs_browse") {
    const r = await http("/api/packs" + (a.query ? "?q=" + encodeURIComponent(a.query) : ""));
    const ps = r.body.packs || [];
    return ps.length ? ps.map((p) => `[${p.id}] ${p.title} · ${p.items} memories · ${p.priceUsd} USDG/read · ${p.reads} reads\n${p.about || ""}`).join("\n\n") : "No pack found.";
  }
  if (name === "pack_buy") {
    const { pack, tx, imported } = await buyPack(a.packId, a.import);
    return `Paid ${tx}\n"${pack.title}" · signature ${pack.verified ? "valid ✓" : "INVALID"}${imported ? ` · ${imported} imported` : ""}\n\n` + pack.items.map((i) => "- " + i.text).join("\n");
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
