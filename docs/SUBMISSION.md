# Submission checklist: CoinGecko × Superteam Long Tail, Consumer Apps track

Requirements are taken from the project's build specification (public submission: live URL, public GitHub, setup and `.env.example`, CoinGecko and Solana usage sections, screenshots or GIFs, a video of at most three minutes, reproduction commands and limitations). Status was verified on 2026-12-12.

| Requirement | Status | Where |
|---|---|---|
| Live URL | Met | https://the-tally-app.vercel.app (API health: https://tally-api.tally-fin-9677b8c0.workers.dev/v1/health) |
| Public GitHub repository | Met | https://github.com/Bibidee/tally (public, default branch `main`) |
| Setup and `.env.example` | Met | [README](../README.md#reproduce-it), [`.env.example`](../.env.example), [DEPLOYMENT.md](DEPLOYMENT.md) |
| CoinGecko usage section | Met | [README: CoinGecko](../README.md#coingecko-the-intelligence-layer), [COINGECKO.md](COINGECKO.md) |
| Solana usage section | Met | [README: Solana](../README.md#solana-where-execution-matters), [ARCHITECTURE.md](ARCHITECTURE.md) |
| Screenshots | Met | 14 production captures in [`docs/img/`](img), shown in the README (sample-data views are labelled) |
| Reproduction commands | Met | `npm test`, `npm run typecheck`, `npm run check:docs`, live and fork commands in [TESTING.md](TESTING.md) |
| Limitations | Met | [LIMITATIONS.md](LIMITATIONS.md) |
| Explorable without funds | Met | sample-data demo, `/explore/<address>`, 373 key-free tests; see the README quick-start table |
| Mainnet execution evidence | Met | six finalized transactions, [EVIDENCE.md](EVIDENCE.md) |
| CoinGecko attribution | Met | in-app and in `/v1/health`; "Data provided by CoinGecko" |
| No custom smart contract | Met | only existing programs (Jupiter, Jupiter Lend, SPL Token, System) |
| Video, at most 3 minutes | **Not in the repository** | script ready in [DEMO.md](DEMO.md); the recording must be made and linked by the team |
| Open-source licence | **Not chosen** | the repository has no `LICENSE` file; the team should pick one if the listing requires it |
| Official submission time | **Unverified from here** | confirm on the official listing |
