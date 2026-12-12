// V4 memory helpers shared by the site, the key client, the MCP server and the SDK.
import { hybridSearch } from "./sealed.js";
import { packVec, unpackVec } from "./vec.js";

const KEEP = ["text", "tags", "source", "author", "ts", "vec", "vm", "pin", "exp"];
// sealed fields of a memory (what goes inside the AES-256-GCM box)
export const plainOf = (m) => Object.fromEntries(KEEP.filter((k) => m[k] !== undefined && m[k] !== null).map((k) => [k, m[k]]));
export const alive = (m) => !m.exp || m.exp > Date.now();

// opts: { pin, ttlDays, expiresAt }
export function buildPlain(base, opts = {}) {
  const p = { ...base };
  if (opts.pin) p.pin = true;
  const exp = opts.expiresAt || (opts.ttlDays ? Date.now() + Number(opts.ttlDays) * 864e5 : 0);
  if (exp) p.exp = Math.round(exp);
  return p;
}

// one recall engine per client: vectors cached in memory only (never written to disk or sent anywhere)
export function createRecall(getEmbedder) {
  const cache = new Map();
  let warm = null;
  const key = (m) => m.id + ":" + (m.ts || 0);
  async function vecs(memories, emb) {
    for (const m of memories) {
      if (cache.has(key(m))) continue;
      if (m.vec) { try { cache.set(key(m), unpackVec(m.vec)); continue; } catch {} }
      cache.set(key(m), await emb.embed(m.text + (m.tags?.length ? " " + m.tags.join(" ") : "")));
    }
  }
  return {
    async vectorFor(text) { const e = await getEmbedder(); return e ? packVec(await e.embed(text)) : null; },
    async recall(memories, query, { limit = 8, tag } = {}) {
      const live = memories.filter(alive);
      let emb = null;
      try { emb = await getEmbedder(); } catch { emb = null; }
      let q = null;
      if (emb && String(query || "").trim()) {
        if (!warm) warm = vecs(live, emb).finally(() => { warm = null; });
        await warm; await vecs(live, emb);
        q = await emb.embed(query);
      }
      return { semantic: !!q, hits: hybridSearch(live, query, q, (m) => cache.get(key(m)) || null, limit, tag) };
    },
  };
}
