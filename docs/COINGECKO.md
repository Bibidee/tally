# CoinGecko as the intelligence layer

| Signal (CoinGecko Pro) | Used for |
|---|---|
| `simple/token_price/solana` (mint-keyed) | reference value of every holding |
| `simple/price usd-coin` ratio → FX | NGN/EUR/GBP… display, bills, invoice reference amounts |
| onchain pools: liquidity, 24h volume, pool count | thin-liquidity / low-volume flags, quote-gap context |
| `tokens/{mint}/info`: top-10 holder %, gt_score | concentration risk flag |
| onchain OHLCV (7d) | volatility flag and "why did it change" attribution |
| `tokens/multi/{mints}` and `tokens/{mint}/info` `image_url` | token logos, resolved by mint address (never symbol), batched 30 per call, cached 24 h (1 h when no usable image), seeded from the info call used for evidence; only https images on CoinGecko/GeckoTerminal hosts are accepted, otherwise the UI shows initials |

`reference value − quote-verified accessible value` is surfaced as the **gap**. Provenance + confidence on every number; stale or missing
data hides figures rather than guessing ("unknown is not zero"). Attribution is shown in the footer and on data screens. Budget:
500 rpm / 500k credits per month; TTL cache, in-flight dedupe, 429 backoff, and a bounded evidence fan-out per load.
`onchain/address/.../portfolio` returned 404 on the entitled plan, so balances come from Helius and valuation from CoinGecko.


## On-chain price fallback and shared resolver
Tokens absent from the main price feed fall back to `/onchain/simple/networks/solana/token_price/{addresses}` (up to 30 per call). These prices carry no timestamp and are labelled a rough reference. `CoinGeckoClient.resolvePrices` is shared by portfolio, affordability and payment preparation. Unknown stays unknown, never zero. Quote-based accessible values are estimates, not guaranteed proceeds.
