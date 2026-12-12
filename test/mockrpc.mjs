// Fake Robinhood Chain RPC: accepts real signed txs, emits real USDG Transfer logs.
import http from "node:http";
import { Transaction, Interface, keccak256 } from "ethers";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168".toLowerCase();
const iface = new Interface(["function transfer(address,uint256)", "function balanceOf(address) view returns (uint256)"]);
const txs = new Map(); const nonces = new Map(); let block = 1000;
const T = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = (a) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
export const injected = new Map(); // hash -> receipt (for tests)
const bal = new Map(); // received USDG per address
export const usdgBalance = (a) => bal.get(a.toLowerCase()) || 0n;
const h = (m, p) => {
  switch (m) {
    case "eth_chainId": return "0x1237";
    case "net_version": return "4663";
    case "eth_blockNumber": return "0x" + block.toString(16);
    case "eth_getBlockByNumber": return { number: typeof p[0] === "string" && p[0].startsWith("0x") ? p[0] : "0x" + block.toString(16), timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16), baseFeePerGas: "0x3b9aca00", hash: "0x" + "ab".repeat(32), parentHash: "0x" + "aa".repeat(32), nonce: "0x0000000000000000", difficulty: "0x0", gasLimit: "0x1c9c380", gasUsed: "0x0", miner: "0x" + "00".repeat(20), extraData: "0x", transactions: [] };
    case "eth_getTransactionCount": return "0x" + (nonces.get(p[0].toLowerCase()) || 0).toString(16);
    case "eth_estimateGas": return "0x186a0";
    case "eth_gasPrice": return "0x3b9aca00";
    case "eth_maxPriorityFeePerGas": return "0x1";
    case "eth_feeHistory": return { oldestBlock: "0x1", baseFeePerGas: ["0x3b9aca00", "0x3b9aca00"], gasUsedRatio: [0.5], reward: [["0x1"]] };
    case "eth_getBalance": return "0xde0b6b3a7640000";
    case "eth_call": return "0x" + (10n ** 12n).toString(16).padStart(64, "0");
    case "eth_sendRawTransaction": {
      const tx = Transaction.from(p[0]); const hash = keccak256(p[0]);
      nonces.set(tx.from.toLowerCase(), tx.nonce + 1); block++;
      const logs = [];
      if (tx.to.toLowerCase() === USDG) { const d = iface.parseTransaction({ data: tx.data }); if (d.name === "transfer") { const to = d.args[0].toLowerCase(); bal.set(to, (bal.get(to) || 0n) + d.args[1]); } if (d.name === "transfer") logs.push({ address: USDG, topics: [T, pad(tx.from), pad(d.args[0])], data: "0x" + d.args[1].toString(16).padStart(64, "0"), blockNumber: "0x" + block.toString(16), transactionHash: hash, logIndex: "0x0", blockHash: "0x" + "cd".repeat(32), transactionIndex: "0x0", removed: false }); }
      txs.set(hash, { tx, block, logs }); return hash;
    }
    case "eth_getTransactionByHash": { const t = txs.get(p[0]); if (!t) return null; return { hash: p[0], from: t.tx.from, to: t.tx.to, nonce: "0x" + t.tx.nonce.toString(16), input: t.tx.data, value: "0x0", blockNumber: "0x" + t.block.toString(16), blockHash: "0x" + "cd".repeat(32), transactionIndex: "0x0", gas: "0x186a0", gasPrice: "0x3b9aca00", chainId: "0x1237", type: "0x2", maxFeePerGas: "0x77359400", maxPriorityFeePerGas: "0x1", v: "0x0", r: "0x1", s: "0x1" }; }
    case "eth_getTransactionReceipt": { if (injected.has(p[0])) return injected.get(p[0]); const t = txs.get(p[0]); if (!t) return null; return { transactionHash: p[0], status: "0x1", blockNumber: "0x" + t.block.toString(16), blockHash: "0x" + "cd".repeat(32), from: t.tx.from, to: t.tx.to, logs: t.logs, gasUsed: "0x5208", cumulativeGasUsed: "0x5208", effectiveGasPrice: "0x3b9aca00", transactionIndex: "0x0", contractAddress: null, logsBloom: "0x" + "00".repeat(256), type: "0x2" }; }
  }
  throw new Error("mock: unsupported " + m);
};
export function start(port = 8899) {
  return new Promise((res) => {
    const s = http.createServer((req, rsp) => { rsp.setHeader("access-control-allow-origin", "*"); rsp.setHeader("access-control-allow-headers", "*"); if (req.method === "OPTIONS") { rsp.end(); return; } let b = ""; req.on("data", (d) => (b += d)).on("end", () => {
      const one = (q) => { try { return { jsonrpc: "2.0", id: q.id, result: h(q.method, q.params || []) }; } catch (e) { return { jsonrpc: "2.0", id: q.id, error: { code: -32000, message: e.message } }; } };
      const q = JSON.parse(b); rsp.setHeader("content-type", "application/json"); rsp.end(JSON.stringify(Array.isArray(q) ? q.map(one) : one(q))); }); });
    s.listen(port, "127.0.0.1", () => res(s));
  });
}
