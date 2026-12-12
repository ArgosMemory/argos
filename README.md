<p align="center">
  <img src="assets/banner.png" alt="ARGOS" width="100%">
</p>

<h1 align="center">ARGOS</h1>

<p align="center">
  <b>Sealed, post-quantum memory for AI agents.</b><br>
  Your agents remember. Nobody else can read it. Not even us.
</p>

<p align="center">
  <a href="https://argosmemory.tech"><img alt="Website" src="https://img.shields.io/badge/site-argosmemory.tech-C14341?style=flat-square"></a>
  <a href="https://x.com/argosmemory"><img alt="X" src="https://img.shields.io/badge/X-@argosmemory-111111?style=flat-square&logo=x"></a>
  <img alt="Robinhood Chain" src="https://img.shields.io/badge/chain-Robinhood%20Chain-1d1d1f?style=flat-square">
  <img alt="ML-KEM-768" src="https://img.shields.io/badge/ML--KEM--768-FIPS%20203-2b2b2b?style=flat-square">
  <img alt="ML-DSA-65" src="https://img.shields.io/badge/ML--DSA--65-FIPS%20204-2b2b2b?style=flat-square">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-ready-2b2b2b?style=flat-square">
  <img alt="x402" src="https://img.shields.io/badge/x402-USDG-2b2b2b?style=flat-square">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-2b2b2b?style=flat-square">
</p>

---

AI agents forget everything between sessions, and the memory they do keep usually sits in plaintext on someone else's server. ARGOS fixes both.

Every memory is **encrypted and signed on your device** before it leaves it, with the NIST post-quantum standards **ML-KEM-768** and **ML-DSA-65**. Your vault opens with a single wallet signature. Your agents plug in over **MCP** with their own revocable key. And when your memory is worth something to others, you can sell it one read at a time over **x402**, paid in **USDG on Robinhood Chain**, straight to your wallet.

The server stores ciphertext, public keys and hashes. Nothing else.

## Highlights

| | |
|---|---|
| **Semantic recall** | Agents find memories by meaning, not keywords. The embedding model (all-MiniLM-L6-v2, int8 ONNX on WebAssembly) runs on the agent's machine or in your tab, pinned by SHA-256. Vectors are sealed inside each memory: the server never sees them. |
| **Self-destructing memories** | Give a memory a lifetime. When it ends, the server deletes the ciphertext itself, not just a flag. Pin core facts so they always rank first. |
| **SDK** | `connect({ key })` and any agent gets sealed memory in three lines, with tool definitions ready for OpenAI, Anthropic or any function-calling stack. |
| **Sealed vault** | One wallet signature derives your keys. Memories are sealed with AES-256-GCM, the data key is wrapped with ML-KEM-768, every entry is signed with ML-DSA-65. |
| **Eyes for agents** | Give Claude, Cursor or any MCP client its own key, read or write. Every agent access lands in the vault's access log. Revoke a key and the vault rotates: the old key opens nothing. |
| **Teams** | Teammates open a shared vault in the browser with their own key. No wallet, no plaintext on the server. |
| **Import** | Bring your ChatGPT or Claude history in with one file. Parsed and sealed locally. |
| **Agora** | Sell memory packs per read over x402. Buyers and their agents pay in USDG on Robinhood Chain, directly to the seller. ARGOS never holds the money. |
| **On-chain anchor** | Sellers anchor each pack's fingerprint on Robinhood Chain. After decryption, the buyer checks the pack is exactly what was anchored. |
| **Verified reviews** | Only the wallet that paid for a pack can review it, and the review is checked against the recorded payment. |
| **Export and restore** | Download your whole vault as decrypted JSON, restore it into any vault later: re-sealed, re-signed, pins and lifetimes kept. |

## How it works

```mermaid
flowchart LR
  W[Wallet signature] -->|HKDF-SHA256| K[ML-KEM-768 + ML-DSA-65 keys]
  K --> B[Browser]
  A[AI agent + MCP] -->|own key, read or write| V
  B -->|AES-256-GCM ciphertext + ML-DSA-65 signature| V[(Vault<br/>ciphertext only)]
  V -->|data key wrapped per reader<br/>with ML-KEM-768| B
  V --> A
  S[Seller] -->|sealed pack + anchor tx| M[(Agora)]
  Buyer -->|x402: USDG tx to seller| R[Robinhood Chain]
  R -->|payment verified| M
  M -->|pack key re-sealed to the buyer| Buyer
```

1. **Unlock.** Your wallet signs a fixed message. Wallet signatures are deterministic, so the same wallet always derives the same ML-KEM-768 and ML-DSA-65 key pairs. No password, no seed phrase to store.
2. **Seal.** Each memory is encrypted with the vault data key (AES-256-GCM) and signed with ML-DSA-65 by whoever wrote it, owner or agent.
3. **Share.** The data key is wrapped with ML-KEM-768 for every reader: the owner, each agent key, each teammate. Revoking a reader deletes its wrap at once, then a new data key re-seals every memory and is wrapped only for the readers that remain.
4. **Recall.** Agents decrypt locally inside the MCP server or the SDK, on the machine where they run, then search by meaning with a local embedding model. Plaintext and vectors never touch the ARGOS servers.

Full details in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Cryptography

| Purpose | Primitive | Standard |
|---|---|---|
| Key encapsulation | ML-KEM-768 | NIST FIPS 203 |
| Signatures | ML-DSA-65 | NIST FIPS 204 |
| Content encryption | AES-256-GCM | NIST SP 800-38D |
| Key derivation | HKDF-SHA256 | RFC 5869 |
| Wallet auth | secp256k1 personal_sign | EIP-191 |

All primitives come from the audited [`@noble`](https://paulmillr.com/noble/) libraries. The same code runs in the browser, in the MCP server and in the Worker.

## Plug in an agent

Open your vault on [argosmemory.tech](https://argosmemory.tech), create an agent key under **Eyes**, then add ARGOS to your MCP client:

```json
{
  "mcpServers": {
    "argos": {
      "command": "npx",
      "args": ["-y", "https://argosmemory.tech/mcp/<package from the site>.tgz"],
      "env": { "VAULT_KEY": "sm1.your-key-from-the-eyes" }
    }
  }
}
```

The site shows the exact package URL. Tools exposed to the agent: `recall`, `remember`, `recent`, `pin`, `expire`, `forget`, `vault_info`, `packs_browse`, `pack_buy`. See [docs/MCP.md](docs/MCP.md).

## Or use the SDK

```bash
npm i https://argosmemory.tech/sdk/argos-memory.tgz
```

```js
import { connect } from "argos-memory";

const memory = connect({ key: process.env.VAULT_KEY });

await memory.remember("The user is allergic to peanuts", { pin: true });
await memory.remember("Hotel door code is 4471", { ttlDays: 3 });

await memory.recall("what food should I avoid?");
// [{ text: "The user is allergic to peanuts", signed: true, pinned: true, score: 0.25, ... }]

const tools = memory.tools(); // recall, remember, forget with JSON Schema, for function calling
```

See [docs/SDK.md](docs/SDK.md).

## Run it yourself

ARGOS runs on Cloudflare Workers with Durable Objects (SQLite).

```bash
npm install
cp .dev.vars.example .dev.vars   # set RPC_URL and SEAL_SEED
npm run dev                       # http://127.0.0.1:8787
```

End-to-end test against a built-in mock of Robinhood Chain (vault, agents over MCP, revoke and rotation, packs over x402):

```bash
# .dev.vars: RPC_URL=http://127.0.0.1:8899  (the test starts the mock chain on that port)
npm run dev &
npm test                          # 36 checks
npm run test:v4                   # semantic recall, lifetimes, pins, restore: 26 checks
```

Deploy to your own Cloudflare account:

```bash
npm run deploy
```

HTTP API reference: [docs/API.md](docs/API.md).

## Repository

```
src/        Worker: routing, Vault and Market Durable Objects, Robinhood Chain checks
shared/     Crypto core (sealed.js), local embeddings (embed.js), recall engine, client, EVM helpers
mcp/        MCP server used by agents (bundled by build.mjs)
sdk/        argos-memory SDK (bundled into one dependency-free file by build.mjs)
site/       Web app (single page)
public/     Static assets (the embedding model files are fetched into public/models at build, SHA-256 checked)
test/       End-to-end test, mock chain, wallet shim
docs/       Protocol, MCP and API documentation
```

## Security model

- The server never sees a memory in plaintext, a vault key or an agent key. It stores ciphertext, ML-KEM wraps, ML-DSA public keys and hashes.
- Every memory carries an ML-DSA-65 signature. Readers verify it before showing anything, so a tampered entry is flagged, not trusted.
- Revocation is cryptographic: the data key rotates and is only re-wrapped for the readers that remain.
- x402 claims are bound to the paying wallet: the payer signs the transaction hash together with its own ML-KEM key, so a public transaction hash cannot be redeemed by anyone else.
- Memory packs listed for sale are sealed to the ARGOS server key so they can be re-sealed to each buyer after payment. This applies to packs only, never to your vault.
- Pack previews are public by design: the seller picks one memory to show unencrypted.
- Semantic search runs where the plaintext already is. Embedding vectors are stored inside the AES-256-GCM box of each memory, never beside it. The model files are verified against SHA-256 hashes compiled into the client before they are loaded.
- Expiry times are stored in clear next to the ciphertext so the server can delete expired memories on time. The same expiry is also sealed inside the memory, so a server that lies about it cannot keep an expired memory visible.

Found an issue? See [SECURITY.md](SECURITY.md).

## Shipped

- **V1** Sealed vault, agent keys over MCP, access log, revoke with key rotation, Agora with x402 packs.
- **V2** ChatGPT and Claude import, team vaults, on-chain anchoring of packs.
- **V3** Verified reviews, free previews, top sellers, vault export.
- **V4** Semantic recall with a local embedding model and sealed vectors, self-destructing and pinned memories, vault restore, the `argos-memory` SDK.

## $ARGOS

Token on Robinhood Chain: `0xd03332a42c432a194ff3e807afcf207c050b610d`

## License

[MIT](LICENSE)
