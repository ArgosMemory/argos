// EVM wallet signatures (personal_sign / EIP-191), verified with noble: no ethers in the Worker.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { utf8, unhex, hex } from "./sealed.js";

export const isEvmAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");
export const isTxHash = (h) => /^0x[0-9a-fA-F]{64}$/.test(h || "");

export function hashPersonal(msg) {
  const m = utf8(msg);
  const pre = utf8(`\x19Ethereum Signed Message:\n${m.length}`);
  const all = new Uint8Array(pre.length + m.length); all.set(pre); all.set(m, pre.length);
  return keccak_256(all);
}
export function recoverAddress(msg, sigHex) {
  const s = unhex(sigHex);
  if (s.length !== 65) throw new Error("bad signature length");
  let v = s[64]; if (v >= 27) v -= 27;
  if (v > 1) throw new Error("bad recovery id");
  const sig = secp256k1.Signature.fromBytes(s.slice(0, 64), "compact").addRecoveryBit(v);
  const pub = sig.recoverPublicKey(hashPersonal(msg)).toBytes(false);
  return "0x" + hex(keccak_256(pub.slice(1)).slice(12));
}
export function verifyEvm(addr, msg, sigHex) {
  try { return recoverAddress(msg, sigHex) === String(addr).toLowerCase(); } catch { return false; }
}
