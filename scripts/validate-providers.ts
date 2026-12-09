/**
 * Live provider validation (gates G1/G2 inputs, G3 simulation). Read-only: NO transaction is signed or broadcast.
 * Run: npx tsx --env-file=<env file> scripts/validate-providers.ts
 * Writes evidence/provider-validation.json with credentials never included.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { MAINNET } from '@tally/contracts';
import { CoinGeckoClient, MainnetRpc, JupiterClient, analysePortfolio, preparePayment, makePrivyVerifier, readUsdcMarket } from '@tally/adapters';
import { Connection } from '@solana/web3.js';
import { formatUnits, parseDecimal } from '@tally/engine';

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} missing`); return v; };
const cg = new CoinGeckoClient({ apiKey: need('COINGECKO_API_KEY') });
const rpc = MainnetRpc.fromHeliusKey(need('HELIUS_API_KEY'));
const jup = new JupiterClient(need('JUPITER_API_KEY'));
const ev: Record<string, unknown> = { generatedAt: new Date().toISOString(), network: 'solana mainnet (read-only; no transactions signed or broadcast)' };
const step = async (name: string, fn: () => Promise<unknown>) => {
  const t = Date.now();
  try { const r = await fn(); ev[name] = { status: 'PASS', ms: Date.now() - t, ...(r as object) }; console.log('PASS', name, Date.now() - t, 'ms'); }
  catch (e) { ev[name] = { status: 'FAIL', ms: Date.now() - t, error: (e as Error).message.replace(/api-key=[^&\s"]+/g, 'api-key=<redacted>').slice(0, 300) }; console.log('FAIL', name, (e as Error).message.slice(0, 200)); }
};

const live = <T>(r: { data: T | null; provenance: { confidence: string; note?: string } }, what: string): T => { if (r.data === null || r.provenance.confidence === 'unavailable') throw new Error(`${what} unavailable: ${r.provenance.note ?? 'no data'}`); return r.data; };
await step('coingecko_key_usage', async () => { const r = await cg.keyUsage(); live(r, 'key usage'); return { usage: r.data, confidence: r.provenance.confidence }; });
await step('coingecko_ngn_fx', async () => { const r = await cg.fiatPerUsd('ngn'); live(r, 'NGN fx'); return { ngnPerUsd: r.data ? Number(r.data.rate.v / 10n ** 12n) / 1e6 : null, updatedAt: r.data?.updatedAt, confidence: r.provenance.confidence }; });
await step('coingecko_supported_currencies', async () => { const r = await cg.supportedCurrencies(); live(r, 'currencies'); return { count: r.data?.length, hasNgn: r.data?.includes('ngn') }; });

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
await step('coingecko_token_evidence_bonk', async () => { const r = await cg.tokenEvidence(BONK); live(r, 'token evidence'); return { evidence: r.data, confidence: r.provenance.confidence }; });
await step('helius_health', async () => ({ slot: (await rpc.health()).slot }));

// A real public address for read-only exploration: BONK's #1 holder per CoinGecko top_holders.
let explore = '';
await step('coingecko_top_holders_pick_address', async () => {
  const r = await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${BONK}/top_holders?holders=10`, { headers: { 'x-cg-pro-api-key': need('COINGECKO_API_KEY') } });
  const j: any = await r.json(); const addrs: string[] = j.data.attributes.holders.map((h: any) => h.address); explore = addrs[0]!; return { candidates: addrs.length };
});
let view: Awaited<ReturnType<typeof analysePortfolio>> | null = null;
await step('portfolio_analysis_public_address', async () => {
  view = await analysePortfolio({ cg, rpc, jup }, explore, 'ngn');
  return { address: explore, holdings: view.holdings.length, referenceTotalUsd: Number(BigInt(view.summary.referenceTotalMicroUsd) / 1000n) / 1000, accessibleUsd: Number(BigInt(view.summary.accessibleMicroUsd) / 1000n) / 1000,
    unquotedReferenceUsd: Number(BigInt(view.summary.unquotedReferenceMicroUsd) / 1000n) / 1000, quoteGapUsd: Number(BigInt(view.summary.quoteGapMicroUsd) / 1000n) / 1000,
    top: view.holdings.slice(0, 8).map(h => ({ symbol: h.symbol, mint: h.mint, status: h.status, flags: h.flags, gapBps: h.gapBps })), provenance: view.provenance.map(p => ({ s: p.source, c: p.confidence })) };
});

// Non-broadcast live-state simulation: public address as *simulated* payer (sigVerify=false, nothing signed).
await step('jupiter_payment_simulation_nonbroadcast', async () => {
  const sol = MAINNET.wsol.mint; const prices = await cg.tokenPrices([sol]); const p = live(prices, 'SOL price').get(sol)!;
  const recipient = '7Hm7dvEtJ6u2Xo1FVrz2rFxmgYSWQd6D3gxvhgNiFPMP'; // arbitrary valid destination for simulation only
  const ref = '11111111111111111111111111111112';
  const bal = (await rpc.tokenBalances(explore)).balances; const solBal = await rpc.solBalance(explore);
  const prep = await preparePayment({ rpc, jup, payer: explore, recipient, reference: ref, inputMint: sol, requiredUsdcBase: 5_000_000n, slippageBps: 50, inputPriceUsd: p.priceUsd, inputDecimals: 9, payerInputBalanceBase: solBal });
  return { note: 'Simulation only. Public address used as simulated payer; nothing signed or sent.', requiredUsdc: '5', maxInputSol: formatUnits(BigInt(prep.disclosure.maxInputBase), 9), minOutUsdc: formatUnits(BigInt(prep.disclosure.minOutBase), 6), route: prep.disclosure.route,
    instructions: prep.report.instructionCount, programs: prep.report.programs, bytes: Buffer.from(prep.unsignedTxB64, 'base64').length, lookupTables: prep.disclosure.lookupTables, simulation: prep.simulation, balancesSeen: bal.length };
});

await step('earn_market_read', async () => { const c = new Connection(`https://mainnet.helius-rpc.com/?api-key=${need('HELIUS_API_KEY')}`, 'confirmed'); const m = await readUsdcMarket(c, jup); return { market: m }; });
await step('privy_jwks', async () => { const r = await fetch(`https://auth.privy.io/api/v1/apps/${need('PRIVY_APP_ID')}/jwks.json`); const j: any = await r.json(); makePrivyVerifier(need('PRIVY_APP_ID')); return { http: r.status, keys: j.keys?.length, alg: j.keys?.[0]?.alg }; });

ev['coingeckoStats'] = cg.stats; ev['jupiterGateStats'] = jup.stats;
mkdirSync('evidence', { recursive: true });
writeFileSync('evidence/provider-validation.json', JSON.stringify(ev, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
const failed = Object.entries(ev).filter(([, v]: any) => v?.status === 'FAIL').map(([k]) => k);
console.log(failed.length ? `FAILED: ${failed.join(', ')}` : 'ALL PASS');
void parseDecimal;
