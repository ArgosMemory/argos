// Sealed memory crypto: runs in the browser, in Node (MCP) and in the Worker.
// ML-KEM-768 wraps keys, ML-DSA-65 signs every memory, AES-256-GCM seals content.
// The server only ever stores ciphertext.
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { gcm } from "@noble/ciphers/aes.js";
import { randomBytes } from "@noble/hashes/utils.js";

export const V = "sm1";
const te = new TextEncoder();
const td = new TextDecoder();
export const utf8 = (s) => te.encode(s);
export const fromUtf8 = (b) => td.decode(b);

export function b64u(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(str) {
  const s = atob(String(str).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const unhex = (h) => {
  h = String(h).replace(/^0x/, "");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
};
export const sha256hex = (data) => hex(sha256(typeof data === "string" ? utf8(data) : data));
export const newId = () => hex(randomBytes(12));
// EVM addresses are case-insensitive, Solana base58 addresses are not
export const norm = (a) => (/^0x[0-9a-fA-F]{40}$/.test(a) ? a.toLowerCase() : String(a));
export { randomBytes };

const kdf = (ikm, info, len) => hkdf(sha256, ikm, utf8(V + "-salt"), utf8(info), len);

// Fixed message: the wallet signature over it is the vault master secret.
// Wallets sign deterministically (RFC 6979), so the same wallet always gets the same keys.
export const keyMessage = (brand, address) =>
  `${brand} sealed memory key\n\nSigning this unlocks your private vault.\nIt does not send a transaction and costs nothing.\nOnly sign it on the official ${brand} site.\n\nWallet: ${norm(address)}`;

export const initMessage = (brand, address, authHash, kemPk, ts) =>
  `${brand} vault creation\n\nWallet: ${norm(address)}\nAuth: ${authHash}\nKey: ${sha256hex(unb64u(kemPk))}\nTime: ${ts}`;

function keysFromSeed(seed) {
  const kem = ml_kem768.keygen(kdf(seed, "kem", 64));
  const dsa = ml_dsa65.keygen(kdf(seed, "dsa", 32));
  const auth = b64u(kdf(seed, "auth", 32));
  return {
    kemPk: b64u(kem.publicKey), kemSk: kem.secretKey,
    dsaPk: b64u(dsa.publicKey), dsaSk: dsa.secretKey,
    auth, authHash: sha256hex(auth),
  };
}

// Owner keys from the wallet signature (hex string 0x...)
export const ownerKeys = (signatureHex) => keysFromSeed(unhex(signatureHex));

// Agent key: random seed, exported once as a string the user pastes in the MCP config
export function newAgent() {
  const seed = randomBytes(32);
  return { seed, ...keysFromSeed(seed) };
}
export const agentKeys = (seed) => keysFromSeed(seed);
export const agentKeyString = (vault, grantId, seed) => `${V}.${norm(vault)}.${grantId}.${b64u(seed)}`;
export function parseAgentKey(str) {
  const p = String(str || "").trim().split(".");
  if (p.length !== 4 || p[0] !== V) throw new Error("bad vault key");
  return { vault: /^[0-9a-f]{40}$/.test(p[1]) ? "0x" + p[1] : p[1], grantId: p[2], seed: unb64u(p[3]) };
}

// --- symmetric ---
export function seal(key, plain, aad) {
  const nonce = randomBytes(12);
  const ct = gcm(key, nonce, aad ? utf8(aad) : undefined).encrypt(plain);
  const out = new Uint8Array(12 + ct.length);
  out.set(nonce); out.set(ct, 12);
  return b64u(out);
}
export function open(key, box, aad) {
  const b = unb64u(box);
  return gcm(key, b.subarray(0, 12), aad ? utf8(aad) : undefined).decrypt(b.subarray(12));
}

// --- key wrapping with ML-KEM-768 ---
export function wrapKey(key, recipientKemPk, label = "wrap") {
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(unb64u(recipientKemPk));
  const kek = kdf(sharedSecret, label, 32);
  return { ct: b64u(cipherText), box: seal(kek, key, label) };
}
export function unwrapKey(wrap, kemSk, label = "wrap") {
  const shared = ml_kem768.decapsulate(unb64u(wrap.ct), kemSk);
  return open(kdf(shared, label, 32), wrap.box, label);
}

// --- signatures ---
export const sign = (dsaSk, msg) => b64u(ml_dsa65.sign(utf8(msg), dsaSk));
export function verify(dsaPk, msg, sig) {
  try { return ml_dsa65.verify(unb64u(sig), utf8(msg), unb64u(dsaPk)); } catch { return false; }
}

// --- memories ---
const entryMsg = (vault, e) => `${V}|entry|${norm(vault)}|${e.id}|${e.ver}|${e.by}|${sha256hex(e.ct)}`;
const entryAad = (vault, id, ver) => `${V}|${norm(vault)}|${id}|${ver}`;

// plain: { text, tags, source, author, ts }
export function sealEntry({ vault, dek, ver, by, dsaSk, plain, id }) {
  id = id || newId();
  const ct = seal(dek, utf8(JSON.stringify(plain)), entryAad(vault, id, ver));
  const e = { id, ver, by, ct };
  e.sig = sign(dsaSk, entryMsg(vault, e));
  return e;
}
// pkOf(by) -> ML-DSA public key of the writer (owner or a grant)
export function openEntry({ vault, dek, entry, pkOf }) {
  const plain = JSON.parse(fromUtf8(open(dek, entry.ct, entryAad(vault, entry.id, entry.ver))));
  const pk = pkOf(entry.by);
  const verified = !!pk && verify(pk, entryMsg(vault, entry), entry.sig);
  return { id: entry.id, ts: entry.ts, by: entry.by, verified, ...plain };
}

// --- memory packs (sold per read over x402) ---
const packMsg = (p) => `${V}|pack|${norm(p.owner)}|${p.id}|${sha256hex(p.ct)}`;
// items: [{text, tags}] ; serverKemPk from GET /api/seal
export function sealPack({ owner, dsaSk, items, serverKemPk, id }) {
  id = id || newId();
  const key = randomBytes(32);
  const ct = seal(key, utf8(JSON.stringify({ items, at: Date.now() })), `${V}|pack|${id}`);
  const p = { id, owner, ct };
  return { id, ct, sig: sign(dsaSk, packMsg(p)), wrap: wrapKey(key, serverKemPk, "pack") };
}
// delivery: response of the x402 endpoint ; buyerKemSk: buyer's ML-KEM secret key
export function openPack(delivery, buyerKemSk) {
  const key = unwrapKey(delivery.wrap, buyerKemSk, "buyer");
  const body = JSON.parse(fromUtf8(open(key, delivery.ct, `${V}|pack|${delivery.id}`)));
  const verified = verify(delivery.ownerDsaPk, packMsg({ owner: delivery.owner, id: delivery.id, ct: delivery.ct }), delivery.sig);
  return { ...body, verified };
}
// x402 claim: the payer wallet signs this so a public tx hash can never be redeemed by someone else
export const claimMessage = (packId, txHash, buyerKemPk) => `x402 memory pack ${packId}\ntx: ${String(txHash).toLowerCase()}\nkey: ${sha256hex(buyerKemPk)}`;
export const verifyPackSig = (p, ownerDsaPk) => verify(ownerDsaPk, packMsg(p), p.sig);

// Server side: re-wrap a pack key from the server key to a buyer key (Worker only)
export function rewrapPack(wrap, serverKemSk, buyerKemPk) {
  const key = unwrapKey(wrap, serverKemSk, "pack");
  return wrapKey(key, buyerKemPk, "buyer");
}
export const serverKeys = (seedHex) => {
  const kem = ml_kem768.keygen(kdf(unhex(seedHex), "server-kem", 64));
  return { kemPk: b64u(kem.publicKey), kemSk: kem.secretKey };
};
export const newKemPair = () => {
  const k = ml_kem768.keygen(randomBytes(64));
  return { kemPk: b64u(k.publicKey), kemSk: k.secretKey };
};

// --- simple local search (runs where the plaintext is: browser or MCP) ---
const words = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 1);
export function search(memories, query, limit = 8, tag) {
  const q = words(query);
  const now = Date.now();
  return memories
    .filter((m) => !tag || (m.tags || []).map((t) => t.toLowerCase()).includes(String(tag).toLowerCase()))
    .map((m) => {
      const w = words(m.text + " " + (m.tags || []).join(" "));
      const set = new Set(w);
      let s = 0;
      for (const x of q) { if (set.has(x)) s += 3; else if (w.some((y) => y.startsWith(x) || x.startsWith(y))) s += 1; }
      if (!q.length) s = 1;
      const age = (now - (m.ts || 0)) / 864e5;
      return { m, s: s + 1 / (1 + age) };
    })
    .filter((x) => x.s > (q.length ? 1 : 0))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.m);
}

// --- semantic recall: meaning (cosine on local embeddings) + keywords + a little recency ---
// vecOf(m) -> Float32Array | null ; qvec: embedding of the query (null = keywords only)
export function hybridSearch(memories, query, qvec, vecOf, limit = 8, tag) {
  const q = words(query);
  const now = Date.now();
  const scored = memories
    .filter((m) => !tag || (m.tags || []).map((t) => t.toLowerCase()).includes(String(tag).toLowerCase()))
    .map((m) => {
      const w = words(m.text + " " + (m.tags || []).join(" "));
      const set = new Set(w);
      let k = 0;
      for (const x of q) { if (set.has(x)) k += 1; else if (w.some((y) => y.startsWith(x) || x.startsWith(y))) k += 0.4; }
      k = q.length ? k / q.length : 0;
      const v = qvec && vecOf(m);
      let sem = 0;
      if (v) { sem = 0; for (let i = 0; i < v.length; i++) sem += v[i] * qvec[i]; }
      const age = (now - (m.ts || 0)) / 864e5;
      const s = (v ? 0.75 * sem + 0.25 * k : k) + 0.03 / (1 + age) + (m.pin ? 0.05 : 0);
      return { m, s, sem: v ? sem : null, k };
    })
    .filter((x) => !q.length || x.k > 0 || (x.sem !== null && x.sem > 0.15))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit);
  return scored.map((x) => ({ ...x.m, score: Math.round(x.s * 100) / 100 }));
}

// on-chain fingerprint of a pack: the seller sends a 0-value tx to itself with this data on Robinhood Chain
export const packDigest = (ct, sig) => sha256hex(String(ct) + "." + String(sig));
export const anchorData = (packId, digest) => "0x" + hex(utf8(`ARGOS pack ${packId} ${digest}`));

// review of a pack, signed by the wallet that paid for it
export const reviewMessage = (packId, txHash, stars, text) => `ARGOS review ${packId}\ntx: ${String(txHash).toLowerCase()}\nstars: ${stars}\n${String(text || "")}`;
