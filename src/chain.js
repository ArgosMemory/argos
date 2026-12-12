// Robinhood Chain mainnet (Arbitrum Orbit L2, gas in ETH)
export const CHAIN_ID = 4663;
export const NETWORK = "robinhood-chain";
export const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
export const EXPLORER = "https://robinhoodchain.blockscout.com";
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"; // Global Dollar, 6 decimals
export const USDG_DECIMALS = 6;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const rpcUrl = (env) => env.RPC_URL || PUBLIC_RPC;
export async function rpc(env, method, params) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(rpcUrl(env), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (r.status === 429) { await new Promise((x) => setTimeout(x, 400 * (i + 1))); continue; }
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || "rpc error");
    return j.result;
  }
  throw new Error("rpc busy");
}

const addrTopic = (a) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

// Checks that tx moved >= minAmount USDG (base units) to payTo. Returns { payer, amount, block }.
// payer = the address the USDG came from (Transfer topic 1).
export async function verifyUsdgPayment(env, txHash, payTo, minAmount, maxAgeSec = 86400) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash || "")) throw new Error("bad tx hash");
  const rc = await rpc(env, "eth_getTransactionReceipt", [txHash]);
  if (!rc) throw new Error("tx not found or not mined yet");
  if (rc.status !== "0x1") throw new Error("tx failed");
  const want = addrTopic(payTo);
  let hit = null;
  for (const l of rc.logs || []) {
    if (l.address.toLowerCase() !== USDG.toLowerCase()) continue;
    if ((l.topics[0] || "").toLowerCase() !== TRANSFER) continue;
    if ((l.topics[2] || "").toLowerCase() !== want) continue;
    const amount = BigInt(l.data);
    if (amount >= BigInt(minAmount) && (!hit || amount > hit.amount)) hit = { amount, payer: "0x" + l.topics[1].slice(26).toLowerCase() };
  }
  if (!hit) throw new Error("no USDG transfer to the pack owner for the price in this tx");
  const blk = await rpc(env, "eth_getBlockByNumber", [rc.blockNumber, false]);
  const age = Math.floor(Date.now() / 1000) - parseInt(blk.timestamp, 16);
  if (age > maxAgeSec) throw new Error("payment too old");
  return { payer: hit.payer, amount: hit.amount.toString(), block: parseInt(rc.blockNumber, 16) };
}

// A pack anchor: tx from the owner to itself, carrying anchorData(packId, digest), mined OK.
export async function verifyAnchor(env, txHash, owner, data) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash || "")) throw new Error("bad tx hash");
  const tx = await rpc(env, "eth_getTransactionByHash", [txHash]);
  if (!tx) throw new Error("tx not found");
  if ((tx.from || "").toLowerCase() !== owner || (tx.to || "").toLowerCase() !== owner) throw new Error("anchor must be sent by the owner to itself");
  if ((tx.input || tx.data || "").toLowerCase() !== data.toLowerCase()) throw new Error("anchor data does not match this pack");
  const rc = await rpc(env, "eth_getTransactionReceipt", [txHash]);
  if (!rc || rc.status !== "0x1") throw new Error("anchor tx not mined");
  return true;
}
