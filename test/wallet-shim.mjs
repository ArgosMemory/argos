import { Wallet, JsonRpcProvider, getBytes } from "ethers";
const rpc = new JsonRpcProvider("http://127.0.0.1:8899", 4663, { staticNetwork: true });
const w = new Wallet(window.__PK || Wallet.createRandom().privateKey, rpc);
let chain = "0x1", known = false;
const ls = {};
window.ethereum = {
  isMetaMask: true,
  on: (e, f) => ((ls[e] ||= []).push(f)), removeListener() {},
  async request({ method, params = [] }) {
    window.__calls = (window.__calls || []).concat(method);
    switch (method) {
      case "eth_requestAccounts": case "eth_accounts": return [w.address.toLowerCase()];
      case "eth_chainId": return chain;
      case "net_version": return String(parseInt(chain, 16));
      case "wallet_switchEthereumChain": if (!known) { const e = new Error("Unrecognized chain ID"); e.code = 4902; throw e; } chain = params[0].chainId; (ls.chainChanged || []).forEach((f) => f(chain)); return null;
      case "wallet_addEthereumChain": known = true; chain = params[0].chainId; (ls.chainChanged || []).forEach((f) => f(chain)); return null;
      case "wallet_revokePermissions": return null;
      case "personal_sign": return w.signMessage(getBytes(params[0]));
      case "eth_sendTransaction": { const t = params[0]; const r = await w.sendTransaction({ to: t.to, data: t.data, value: t.value || 0, gasLimit: t.gas || 200000 }); return r.hash; }
      default: return rpc.send(method, params);
    }
  },
};
