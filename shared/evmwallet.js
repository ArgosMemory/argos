// Browser wallet adapter for Robinhood Chain (MetaMask, Rabby, Phantom EVM, Coinbase...).
// Never auto-connects: connectWallet() is only called from a click.
const CHAIN = {
  chainId: "0x1237", chainName: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"], blockExplorerUrls: ["https://robinhoodchain.blockscout.com"],
};
const found = new Map();
if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (e) => found.set(e.detail.info.rdns, e.detail));
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
export const listWallets = () => [...found.values()].map((d) => ({ id: d.info.rdns, name: d.info.name, icon: d.info.icon }));
const pickProvider = (id) => (id && found.get(id)?.provider) || [...found.values()][0]?.provider || window.ethereum;

async function ensureChain(p) {
  if ((await p.request({ method: "eth_chainId" })) === CHAIN.chainId) return;
  try { await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN.chainId }] }); }
  catch (e) {
    if (e.code !== 4902 && !/unrecognized|not added|unknown chain/i.test(e.message || "")) throw e;
    await p.request({ method: "wallet_addEthereumChain", params: [CHAIN] });
  }
}
const toHex = (s) => "0x" + Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("");

export async function connectWallet(id) {
  const p = pickProvider(id);
  if (!p) throw new Error("No EVM wallet found. Install MetaMask, Rabby or Phantom.");
  const [acc] = await p.request({ method: "eth_requestAccounts" });
  if (!acc) throw new Error("wallet connection refused");
  const address = acc.toLowerCase();
  return {
    provider: p, address,
    signMessage: (text) => p.request({ method: "personal_sign", params: [toHex(text), address] }),
    async sendTransaction({ to, data }) {
      await ensureChain(p);
      return p.request({ method: "eth_sendTransaction", params: [{ from: address, to, data, value: "0x0" }] });
    },
    async disconnect() { try { await p.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }); } catch {} },
    on: (ev, fn) => { try { p.on?.(ev, fn); } catch {} },
  };
}
