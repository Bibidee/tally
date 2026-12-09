#!/usr/bin/env bash
# Rotate provider credentials after the OLD ones were exposed. You create the new keys at each provider, then run this ONCE.
# It only pushes values to Cloudflare Worker secrets; nothing is written to disk or git.
#   NEW_COINGECKO_API_KEY=... NEW_JUPITER_API_KEY=... NEW_HELIUS_API_KEY=... NEW_PRIVY_APP_SECRET=... CLOUDFLARE_API_TOKEN=... scripts/rotate-secrets.sh
# Afterwards: revoke the old keys at each provider, delete the old Cloudflare API token, and redeploy: (cd apps/api && npx wrangler deploy)
set -euo pipefail; cd "$(dirname "$0")/../apps/api"
put() { local name=$1 var=$2; [ -n "${!var:-}" ] || { echo "skip $name ($var not set)"; return; }; printf '%s' "${!var}" | npx wrangler secret put "$name" >/dev/null && echo "updated $name"; }
put COINGECKO_API_KEY NEW_COINGECKO_API_KEY; put JUPITER_API_KEY NEW_JUPITER_API_KEY; put HELIUS_API_KEY NEW_HELIUS_API_KEY; put PRIVY_APP_SECRET NEW_PRIVY_APP_SECRET
echo "Done. Verify: curl -s https://tally-api.tally-fin-9677b8c0.workers.dev/v1/health"
