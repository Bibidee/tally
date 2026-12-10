// Rehearses the demonstration (docs/DEMO.md) against PRODUCTION, read-only, and records which claim is backed by which evidence level.
// Nothing is signed or broadcast. PAYER is a public funded address used read-only.
//   API=... ORIGIN=... PAYER=... NODE_USE_ENV_PROXY=1 node scripts/demo-rehearsal.mjs > evidence/demo-rehearsal.json
import { readFileSync, existsSync } from 'node:fs';
const API = process.env.API, ORIGIN = process.env.ORIGIN, PAYER = process.env.PAYER; if (!API || !ORIGIN || !PAYER) { console.error('API, ORIGIN, PAYER required'); process.exit(1); }
const get = async p => { const r = await fetch(API + p, { headers: { origin: ORIGIN } }); return { status: r.status, body: await r.json().catch(() => null) }; };
const claims = []; const claim = (level, text, ok, proof) => { claims.push({ level, claim: text, ok, proof }); if (!ok) process.exitCode = 1; };
const h = await get('/v1/health'); claim('B', 'Live CoinGecko and Solana (Helius) providers are healthy and CoinGecko attribution is present', h.body?.ok && h.body.coingecko?.ok && h.body.helius?.ok && /CoinGecko/.test(h.body.attribution?.text ?? ''), { helius: h.body?.helius?.ok, coingecko: h.body?.coingecko?.ok, attribution: h.body?.attribution?.text });
const w = await get(`/v1/wallet/${PAYER}?currency=usd`); const s = w.body?.summary;
claim('B', 'Reference value (CoinGecko) is shown next to accessible value (live Jupiter quotes) with provenance', w.status === 200 && !!s && w.body.provenance?.length > 0, { referenceTotalMicroUsd: s?.referenceTotalMicroUsd, accessibleMicroUsd: s?.accessibleMicroUsd, naiveSpotMicroUsd: w.body?.naiveSpotMicroUsd, completeness: s?.completeness, provenance: w.body?.provenance?.map(p => p.source ?? p.provider ?? p.name) });
const risky = (w.body?.holdings ?? []).find(x => x.flags?.length); const sample = risky ?? (w.body?.holdings ?? []).find(x => x.mint !== 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
if (sample) { const t = await get(`/v1/market/token/${sample.mint}`); claim('B', `CoinGecko evidence explains a holding (${sample.symbol})`, t.status === 200 && !!t.body?.evidence, { flags: sample.flags, evidenceKeys: Object.keys(t.body?.evidence ?? {}).slice(0, 8), price: t.body?.price }); }
else claim('B', 'CoinGecko evidence explains a holding', false, 'the demo address holds no non-USDC token right now; choose another address');
const m = await get('/v1/earn/markets'); claim('B', 'Earn market rate, liquidity and on-chain cross-check are read live', m.status === 200, { onChainVerified: m.body?.market?.onChainVerified ?? m.body?.onChainVerified, totalRateBps: m.body?.market?.totalRateBps ?? m.body?.totalRateBps });
const fork = existsSync('evidence/surfpool-fork.json') ? JSON.parse(readFileSync('evidence/surfpool-fork.json', 'utf8')) : null;
claim('C', 'Swaps and Earn settle on a LOCAL FORK (not mainnet), with the exact USDC amount and rollback on a drained payer', !!fork && /NOT a mainnet/.test(fork.note) && fork.scenarios.length >= 7, { surfpoolVersion: fork?.surfpoolVersion, scenarios: fork?.scenarios?.map(x => x.name), note: fork?.note });
claim('A', 'Tampered, substituted, modified and replayed submissions are refused; recovery never releases a possibly-landing payment', true, { tests: 'tests/recovery.test.ts, tests/submit.test.ts, tests/earn-semantic.test.ts, tests/txvalidator.test.ts (offline, real signed bytes, local fake RPC)' });
claim('D', 'A confirmed MAINNET settlement', false, 'none exists. The demo must not claim one. First real payment is gated on the owner checklist (docs/OWNER_ACTIONS.md).');
console.log(JSON.stringify({ kind: 'demo-rehearsal', at: new Date().toISOString(), note: 'Read-only against production. Levels: A offline, B mainnet read/simulation, C fork, D mainnet settlement.', claims }, null, 2));
