// argos-memory: sealed, post-quantum memory for any AI agent, in three lines.
//   import { connect } from "argos-memory";
//   const memory = connect({ key: process.env.VAULT_KEY });
//   await memory.remember("The user prefers short answers"); await memory.recall("how should I answer?");
// Everything is decrypted, embedded and searched on this machine. The server only ever sees ciphertext.
import { createKeyClient } from "../shared/client.js";
import { loadEmbedder, MODEL_FILES } from "../shared/embed.js";

const DEFAULT_URL = "__URL__";

async function fileGetter(base, cacheDir) {
  let fs = null, path = null, os = null;
  if (typeof process !== "undefined" && process.versions?.node) {
    try { fs = await import("node:fs"); path = await import("node:path"); os = await import("node:os"); } catch {}
  }
  const dir = fs && (cacheDir || path.join(process.env.ARGOS_CACHE || path.join(os.homedir(), ".cache", "argos"), "models"));
  return async (name, p) => {
    const f = dir && path.join(dir, MODEL_FILES[name].sha256 + "-" + p.split("/").pop());
    if (f) { try { return new Uint8Array(fs.readFileSync(f)); } catch {} }
    const r = await fetch(base + p);
    if (!r.ok) throw new Error("model download failed: HTTP " + r.status);
    const b = new Uint8Array(await r.arrayBuffer());
    if (f) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, b); }
    return b;
  };
}

// opts: { key (agent or team key from the site), url?, semantic? (default true), cacheDir? }
export function connect({ key, url, semantic = true, cacheDir } = {}) {
  if (!key) throw new Error("argos-memory: pass the agent key from the site (sm1.…)");
  const base = String(url || DEFAULT_URL).replace(/\/$/, "");
  const kc = createKeyClient({ base, key });
  if (semantic) kc.setEmbedder(async () => loadEmbedder(await fileGetter(base, cacheDir)));
  const day = (t) => (t ? new Date(t).toISOString() : null);
  const view = (m) => ({ id: m.id, text: m.text, tags: m.tags || [], author: m.author || m.by, createdAt: day(m.ts), signed: !!m.verified, pinned: !!m.pin, expiresAt: day(m.exp), ...(m.score != null ? { score: m.score } : {}) });
  const api = {
    /** Search by meaning (semantic + keywords). Returns the best matches first. */
    async recall(query, { limit = 8, tag } = {}) { const r = await kc.recall(query, { limit, tag }); return r.hits.map(view); },
    /** Seal, sign and store a memory. opts: { tags, pin, ttlDays } */
    async remember(text, { tags = [], pin = false, ttlDays = 0 } = {}) { return kc.remember(text, tags, { pin, ttlDays }); },
    /** Latest memories, pinned first. */
    async recent(limit = 20) { return (await kc.memories()).sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || (b.ts || 0) - (a.ts || 0)).slice(0, limit).map(view); },
    async all() { return (await kc.memories()).map(view); },
    async pin(id, pinned = true) { await kc.update(id, { pin: pinned }); },
    /** Give a memory a lifetime in days (0 = forever). The server deletes the ciphertext when it expires. */
    async expire(id, ttlDays) { await kc.update(id, ttlDays > 0 ? { ttlDays } : { expiresAt: 0 }); },
    async forget(id) { await kc.forget(id); },
    async info() { const s = kc.state || (await kc.unlock()); return { vault: s.address, label: s.label, scope: s.scope, keyVersion: s.ver }; },
    /** Tool definitions (JSON Schema) for function calling: OpenAI, Anthropic, Vercel AI SDK, LangChain... */
    tools() { return tools(api); },
  };
  return api;
}

export function tools(memory) {
  return [
    { name: "recall", description: "Search the user's long-term memory by meaning. Call it before answering anything personal or project related.",
      parameters: { type: "object", properties: { query: { type: "string", description: "What you want to know, in natural language" }, limit: { type: "number" } }, required: ["query"] },
      execute: ({ query, limit }) => memory.recall(query, { limit: limit || 8 }) },
    { name: "remember", description: "Save a durable fact, preference or decision about the user. Pin core facts, give temporary ones a lifetime in days.",
      parameters: { type: "object", properties: { text: { type: "string" }, tags: { type: "array", items: { type: "string" } }, pin: { type: "boolean" }, ttl_days: { type: "number" } }, required: ["text"] },
      execute: async ({ text, tags, pin, ttl_days }) => ({ id: await memory.remember(text, { tags: tags || [], pin: !!pin, ttlDays: ttl_days || 0 }) }) },
    { name: "forget", description: "Delete one memory by id.",
      parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      execute: async ({ id }) => { await memory.forget(id); return { ok: true }; } },
  ];
}
