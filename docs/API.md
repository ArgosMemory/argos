# HTTP API

Base URL: `https://argosmemory.tech`. All bodies are JSON.

## Public

| Method | Path | Description |
|---|---|---|
| GET | `/api/status` | Network, USDG address, RPC mode, counters |
| GET | `/api/seal` | Server ML-KEM-768 public key used to seal packs for sale |
| POST | `/api/rpc` | Read-only Robinhood Chain JSON-RPC proxy (allow-listed methods) |
| GET | `/api/packs?q=&owner=` | Packs on the Agora with ratings |
| GET | `/api/packs/:id` | One pack |
| GET | `/api/packs/:id/reviews` | Verified reviews |
| POST | `/api/packs/:id/review` | Review signed by the paying wallet `{tx, stars, text, signature}` |
| GET | `/api/sellers` | Top sellers by USDG earned |
| GET, POST | `/api/x402/packs/:id` | x402 resource: 402 with payment requirements, then `X-PAYMENT` claim |

## Vault (`/api/v/:wallet/...`)

Authenticated with `Authorization: Owner <auth>` or `Authorization: Agent <grantId>.<auth>`. The server only compares SHA-256 hashes.

| Method | Path | Who | Description |
|---|---|---|---|
| POST | `/init` | wallet signature | Create the vault |
| GET | `/exists` | anyone | Vault exists |
| GET | `/keys` | anyone | Public keys (owner, grants) |
| GET | `/me` | owner, agent | Own wrap of the data key, version, scope |
| GET | `/entries` | owner, agent | Ciphertext entries |
| POST | `/entries` | owner, write agent | Add sealed entries (`{id, ver, by, ct, sig, exp?}`, `exp` = deletion time in ms) |
| DELETE | `/entries/:id` | owner, write agent | Delete one entry |
| POST | `/grants` | owner | Add an agent or teammate key |
| DELETE | `/grants/:id` | owner | Revoke, flags rotation |
| POST | `/rotate` | owner | New data key, every entry re-sealed |
| GET | `/log` | owner | Access log (includes `expire` events) |

## Seller (`X-Vault` header + owner auth)

| Method | Path | Description |
|---|---|---|
| POST | `/api/packs` | Publish a sealed pack |
| POST | `/api/packs/:id/anchor` | Record the on-chain anchor transaction |
| DELETE | `/api/packs/:id` | Withdraw a pack |
