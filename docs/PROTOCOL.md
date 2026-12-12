# ARGOS protocol

This document describes how ARGOS seals memory, shares it with agents and sells it per read. Source of truth: [`shared/sealed.js`](../shared/sealed.js).

## Keys

**Owner.** The wallet signs a fixed, human-readable message (`keyMessage`). EVM wallets sign deterministically (RFC 6979), so the same wallet always produces the same signature, which becomes the vault seed. From it, HKDF-SHA256 derives:

| Label | Output |
|---|---|
| `kem` | ML-KEM-768 key pair (decapsulation key never leaves the device) |
| `dsa` | ML-DSA-65 key pair used to sign memories |
| `auth` | 32-byte bearer secret; the vault only stores its SHA-256 |

The vault is created once with a second wallet signature (`initMessage`) that binds the wallet address, the auth hash and the ML-KEM public key, with a timestamp valid for 10 minutes.

**Agents and teammates.** Each agent key is a random 32-byte seed, shown once to the owner as `sm1.<vault>.<grantId>.<seed>`. The same HKDF labels derive its own ML-KEM-768 and ML-DSA-65 keys and auth secret. A grant is `read` or `write` and can expire.

## Sealing a memory

```
data key (DEK)       32 random bytes, one per vault version
entry ciphertext     AES-256-GCM(DEK, {text, tags, source, author, ts, vec?, vm?, pin?, exp?}), AAD = vault | id | version
entry signature      ML-DSA-65(writer key, vault | id | version | writer | SHA-256(ciphertext))
```

The server stores the ciphertext, the signature, the writer id and the version. Readers verify the ML-DSA-65 signature with the writer's public key before showing an entry; an invalid one is marked unverified.

## Sharing the data key

The DEK is wrapped for every reader with ML-KEM-768: encapsulate to the reader's public key, derive a key-encryption key with HKDF, seal the DEK with AES-256-GCM. The vault holds one wrap per reader (owner, each live agent, each teammate).

## Revocation and rotation

Revoking a grant immediately deletes its wrap and invalidates its auth secret, and flags the vault for rotation. On the owner's next unlock the client generates a new DEK, re-seals and re-signs **every** memory, and wraps the new DEK only for the owner and the remaining live grants. The server refuses a rotation that does not include every memory. A revoked key can no longer authenticate and has no wrap for any version.

## Access log

Agent reads, writes and deletes, plus every grant, revoke and rotation, are recorded with the actor and time, visible to the owner and kept for 30 days.

## Agora: memory packs over x402

1. **Publish.** The seller selects memories. The client seals them into a pack with a fresh pack key, signs the pack with the seller's ML-DSA-65 key, and wraps the pack key to the ARGOS server ML-KEM-768 key (`GET /api/seal`). Price is set in USDG.
2. **Anchor.** Optionally, the seller sends a 0-value transaction to itself on Robinhood Chain whose data is `ARGOS pack <id> <sha256(ciphertext.signature)>`. The server verifies sender, receiver, data and receipt before recording it.
3. **Pay.** The buyer requests `/api/x402/packs/<id>`, receives HTTP 402 with the exact USDG amount and the seller address, and sends the USDG transfer on Robinhood Chain directly to the seller.
4. **Claim.** The buyer signs `x402 memory pack <id> / tx: <hash> / key: <sha256 of buyer ML-KEM key>` with the paying wallet. The server checks the transfer on-chain (amount, recipient, success), checks the signer is the payer, then re-wraps the pack key from the server key to the buyer's ML-KEM key. A transaction hash can only be redeemed by the wallet that paid it, a limited number of times for retries.
5. **Open.** The buyer decrypts locally, verifies the seller's ML-DSA-65 signature and, if anchored, recomputes the fingerprint and compares it with the on-chain transaction.

## Semantic recall

```
model        all-MiniLM-L6-v2, int8 ONNX, 384 dimensions, run with onnxruntime-web (WebAssembly)
files        /models/minilm-l6-v2-int8.onnx, /models/minilm-tokenizer.json, /models/ort.wasm
pinning      SHA-256 of each file compiled into the client; any other file is refused
vector       mean pooled, L2 normalised, quantised to int8 per vector, base64url: field `vec` inside the sealed memory
ranking      0.75 x cosine + 0.25 x keyword match + small recency and pin boosts
```

Embeddings are computed where the plaintext is: in the owner's tab, in the MCP server or in the SDK. Memories written before V4 are embedded on the fly in memory when they are first searched. Vectors are never written to disk in clear and never sent to the server outside the sealed memory.

## Lifetimes and pins

- `exp` (ms timestamp) is sealed inside the memory and also sent in clear with the entry. The vault deletes expired entries on every request and on a Durable Object alarm set to the next expiry, and logs an `expire` event.
- Clients hide any memory whose sealed `exp` has passed, whatever the server returns.
- `pin` is sealed inside the memory. Pinned memories rank first in recall and lists. Pinning re-seals and re-signs the memory under the same id.
- Rotation keeps `vec`, `pin` and `exp`.

## Reviews, previews, export

- **Reviews**: signed by the wallet that paid (`ARGOS review <id> / tx / stars / text`), accepted only if a recorded payment for that pack matches the signer. Sellers cannot review their own packs.
- **Preview**: the seller may publish one memory of the pack in plaintext. It is public by design.
- **Export**: the client decrypts the vault and downloads it as JSON. Nothing is sent to the server.
- **Restore**: an export can be imported into any vault. Each memory is re-sealed with the target vault's data key and re-signed by its owner; pins and lifetimes are kept, expired memories are skipped.

## What the server can and cannot see

| Server sees | Server never sees |
|---|---|
| Ciphertext, signatures, public keys | Memory plaintext |
| SHA-256 of auth secrets | Vault seed, agent seeds, ML-KEM decapsulation keys |
| Access log metadata | The data key |
| Expiry time of self-destructing memories | Embedding vectors (sealed with the text) |
| Pack prices, titles, previews chosen by the seller | Vault memories that were never put in a pack |

Packs for sale are wrapped to the server key so they can be re-sealed to buyers; this is the only content the server can open, and only for listed packs.
