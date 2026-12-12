# ARGOS MCP server

The MCP server runs on the agent's machine. It decrypts memories locally with the agent key and never sends plaintext to the ARGOS servers.

## Install

Create an agent key on [argosmemory.tech](https://argosmemory.tech) (**Eyes**), then add to your MCP client config (Claude Desktop, Claude Code, Cursor, any MCP client):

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

| Variable | Required | Purpose |
|---|---|---|
| `VAULT_KEY` | yes | Agent key from the site (`sm1.<vault>.<grant>.<seed>`) |
| `VAULT_URL` | no | Another ARGOS deployment |
| `ARGOS_SEMANTIC` | no | `0` turns semantic recall off (keywords only) |
| `ARGOS_CACHE` | no | Where the embedding model is cached (default `~/.cache/argos`) |
| `AGENT_WALLET_KEY` | no | Private key of the agent's own wallet, only to buy packs (USDG + a little ETH for gas on Robinhood Chain) |

## Tools

| Tool | What it does |
|---|---|
| `recall` | Search by meaning (local embeddings) and keywords, decrypted locally, signatures checked |
| `remember` | Save a fact; encrypted and ML-DSA-65 signed before it leaves the machine. Optional `pin`, `ttl_days` (write keys) |
| `pin` | Pin or unpin a memory so it ranks first (write keys) |
| `expire` | Give a memory a lifetime in days, 0 = forever; the server deletes the ciphertext when it ends (write keys) |
| `recent` | Latest memories, pinned first |
| `forget` | Delete one memory by id (write keys) |
| `vault_info` | Vault, access level, crypto in use |
| `packs_browse` | Browse memory packs on the Agora |
| `pack_buy` | Pay one read over x402 with the agent wallet, decrypt, optionally import into the vault |

## Build from source

```bash
npm install
npm run build        # writes public/mcp/argos-mcp-<hash>.tgz and public/mcp/server.mjs
VAULT_KEY=sm1... VAULT_URL=http://127.0.0.1:8787 node public/mcp/server.mjs
```
