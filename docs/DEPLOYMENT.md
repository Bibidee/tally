# Deployment

**Worker + D1 (Cloudflare):** requires a scoped API token (Workers Scripts:Edit, D1:Edit, Account Settings:Read) and account id.
```bash
cd apps/api
export CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=…
npx wrangler d1 migrations apply tally --remote            # D1 `tally`; 0001 init and 0002 invoice reservation applied
for k in COINGECKO_API_KEY JUPITER_API_KEY HELIUS_API_KEY PRIVY_APP_SECRET; do npx wrangler secret put $k; done
# set ALLOWED_ORIGINS and APP_URL in wrangler.toml to the exact Vercel origin, then:
npx wrangler deploy
```
Bundle: 1.86 MB (359 KB gzip), within the free plan size limit. **Verify CPU time** on the free plan with real traffic; if payment preparation exceeds it,
use Workers Paid or the Railway fallback (same Hono app via `apps/api/dev/node-server.ts`).

**Branches:** `main` is the production branch. Pushing `main` deploys the web app on Vercel (Git-connected project `tally-app`); the Worker is deployed with `wrangler deploy` from the same commit (there are no Cloudflare credentials in CI by design).

**Rotating credentials:** `scripts/rotate-secrets.sh` updates Worker secrets from `NEW_*` environment variables; revoke the old keys at each provider afterwards.

**Web (Vercel):** project root `apps/web` (install at repo root), env `NEXT_PUBLIC_PRIVY_APP_ID`, `NEXT_PUBLIC_API_URL` (the Worker URL). Then in the
Privy dashboard add the Vercel origin under **Allowed origins** and enable Email + Wallet login with Solana embedded wallets.
