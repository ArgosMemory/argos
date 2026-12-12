// Local sentence embeddings for semantic recall.
// all-MiniLM-L6-v2 (int8 ONNX, 384 dims) on onnxruntime-web (WASM), same code in the browser and in the MCP server.
// The text and its vector never leave the machine: the vector is sealed inside the memory with AES-256-GCM.
import * as ort from "onnxruntime-web/wasm";
import { Tokenizer } from "@huggingface/tokenizers";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const EMBED_MODEL = "minilm-l6-v2";
export const EMBED_DIMS = 384;
const MAX_TOKENS = 256;

// Files are served by the ARGOS site (/models/...) and pinned here by SHA-256: a swapped file is refused.
export const MODEL_FILES = {
  model: { path: "/models/minilm-l6-v2-int8.onnx", sha256: "8199be6f699a395f99f89df973f9dc5285fbcfcdb2ae1a4e1201dab014f3d2a6" },
  tokenizer: { path: "/models/minilm-tokenizer.json", sha256: "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037" },
  wasm: { path: "/models/ort.wasm", sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d" },
};
export const checkFile = (name, bytes) => {
  const got = bytesToHex(sha256(bytes));
  if (got !== MODEL_FILES[name].sha256) throw new Error(`embedding ${name} failed its SHA-256 pin`);
  return bytes;
};

// getFile(name, path) -> Uint8Array (fetch in the browser, disk cache + fetch in the MCP server)
export async function loadEmbedder(getFile) {
  const [model, tokenizer, wasm] = await Promise.all(["model", "tokenizer", "wasm"].map(async (n) => checkFile(n, await getFile(n, MODEL_FILES[n].path))));
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = wasm;
  const tok = new Tokenizer(JSON.parse(new TextDecoder().decode(tokenizer)), {});
  const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  const needsTypes = session.inputNames.includes("token_type_ids");
  async function embed(text) {
    const enc = tok.encode(String(text || " ").slice(0, 4000));
    let ids = enc.ids, mask = enc.attention_mask;
    if (ids.length > MAX_TOKENS) { ids = [...ids.slice(0, MAX_TOKENS - 1), ids[ids.length - 1]]; mask = mask.slice(0, MAX_TOKENS); }
    const n = ids.length;
    const t = (a) => new ort.Tensor("int64", BigInt64Array.from(a, BigInt), [1, n]);
    const feeds = { input_ids: t(ids), attention_mask: t(mask) };
    if (needsTypes) feeds.token_type_ids = t(new Array(n).fill(0));
    const out = await session.run(feeds);
    const h = (out.last_hidden_state || out[session.outputNames[0]]).data;
    const v = new Float32Array(EMBED_DIMS);
    let m = 0;
    for (let i = 0; i < n; i++) { if (!mask[i]) continue; m++; for (let d = 0; d < EMBED_DIMS; d++) v[d] += h[i * EMBED_DIMS + d]; }
    let norm = 0;
    for (let d = 0; d < EMBED_DIMS; d++) { v[d] /= m || 1; norm += v[d] * v[d]; }
    norm = Math.sqrt(norm) || 1;
    for (let d = 0; d < EMBED_DIMS; d++) v[d] /= norm;
    return v;
  }
  return { model: EMBED_MODEL, embed };
}

export { packVec, unpackVec, cosine } from "./vec.js";
