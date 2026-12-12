#!/usr/bin/env bash
# Deploy ARGOS to Cloudflare Workers.
# First run: creates the KV namespace and asks for the two secrets. Next runs: build + deploy only.
set -e
cd "$(dirname "$0")/.."
if [ ! -d node_modules ] || ! cmp -s package.json node_modules/.pkg-stamp; then npm install --no-audit --no-fund && cp package.json node_modules/.pkg-stamp; fi

if grep -q REPLACE_KV_ID wrangler.toml; then
  id=$(npx wrangler kv namespace create ARGOS_DB 2>&1 | grep -oE '[0-9a-f]{32}' | head -1)
  [ -n "$id" ] || { echo "KV namespace creation failed"; exit 1; }
  sed -i "s/REPLACE_KV_ID/$id/" wrangler.toml
  echo "KV ARGOS_DB: $id"
  echo "Robinhood Chain RPC URL (private endpoint recommended):"; npx wrangler secret put RPC_URL
  echo "Generating SEAL_SEED (keep a copy somewhere safe: packs for sale are sealed to it)"
  openssl rand -hex 32 | tee .seal_seed_backup | npx wrangler secret put SEAL_SEED
fi

node build.mjs
npx wrangler deploy
