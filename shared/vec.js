// int8 vectors sealed inside memories (384 dims -> 512 base64url chars)
// --- vectors stored inside the sealed memory: int8, base64url (512 chars) ---
const b64u = (b) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = (s) => { const r = atob(s.replace(/-/g, "+").replace(/_/g, "/")); const o = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) o[i] = r.charCodeAt(i); return o; };
export function packVec(v) {
  const q = new Int8Array(v.length);
  let mx = 0;
  for (let i = 0; i < v.length; i++) mx = Math.max(mx, Math.abs(v[i]));
  for (let i = 0; i < v.length; i++) q[i] = Math.round((v[i] / (mx || 1)) * 127);
  return b64u(new Uint8Array(q.buffer));
}
export function unpackVec(s) {
  const q = new Int8Array(unb64u(s).buffer);
  const v = new Float32Array(q.length);
  let n = 0;
  for (let i = 0; i < q.length; i++) { v[i] = q[i]; n += q[i] * q[i]; }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < q.length; i++) v[i] /= n;
  return v;
}
export const cosine = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
