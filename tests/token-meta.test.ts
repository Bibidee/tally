import { describe, it, expect } from 'vitest';
import { CoinGeckoClient, safeImageUrl } from '@tally/adapters';
import { holdingStatus, exceptionText } from '../apps/web/lib/labels';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', SOL = 'So11111111111111111111111111111111111111112';
const IMG = (n: string) => `https://coin-images.coingecko.com/coins/images/${n}/large/x.png?1`;
const resp = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const row = (address: string, symbol: string, image_url: unknown) => ({ id: `solana_${address}`, type: 'token', attributes: { address, name: symbol, symbol, image_url } });

describe('token logos resolve by mint address, with caching and safe URLs', () => {
  it('batches uncached mints into one call and keys the result by mint, not symbol', async () => {
    const urls: string[] = []; const f: any = async (u: string) => { urls.push(String(u)); return resp({ data: [row(USDC, 'USDC', IMG('6319')), row(BONK, 'Bonk', IMG('28600'))] }); };
    const cg = new CoinGeckoClient({ apiKey: 'k', fetchImpl: f }); const r = await cg.tokenMeta([USDC, BONK]);
    expect(urls).toHaveLength(1); expect(urls[0]).toContain(`/onchain/networks/solana/tokens/multi/${USDC},${BONK}`);
    expect(r.data!.get(USDC)!.imageUrl).toBe(IMG('6319')); expect(r.data!.get(BONK)!.imageUrl).toBe(IMG('28600'));
  });
  it('an impostor with the same symbol but a different mint never receives another token\'s logo', async () => {
    const fake = 'FakeUsdc1111111111111111111111111111111111111';
    const f: any = async () => resp({ data: [row(USDC, 'USDC', IMG('6319')), row(fake, 'USDC', undefined)] });
    const r = await new CoinGeckoClient({ apiKey: 'k', fetchImpl: f }).tokenMeta([USDC, fake]);
    expect(r.data!.get(USDC)!.imageUrl).toBe(IMG('6319')); expect(r.data!.get(fake)!.imageUrl).toBeUndefined();
  });
  it('reuses cached metadata: a second request for the same mints makes no API call', async () => {
    let n = 0; const f: any = async () => { n++; return resp({ data: [row(USDC, 'USDC', IMG('6319'))] }); };
    const cg = new CoinGeckoClient({ apiKey: 'k', fetchImpl: f }); await cg.tokenMeta([USDC]); await cg.tokenMeta([USDC]); await cg.tokenMeta([USDC]);
    expect(n).toBe(1);
  });
  it('only fetches the mints that are not cached yet', async () => {
    const urls: string[] = []; const f: any = async (u: string) => { urls.push(String(u)); return resp({ data: [row(urls.length === 1 ? USDC : BONK, 'T', IMG('1'))] }); };
    const cg = new CoinGeckoClient({ apiKey: 'k', fetchImpl: f }); await cg.tokenMeta([USDC]); await cg.tokenMeta([USDC, BONK]);
    expect(urls).toHaveLength(2); expect(urls[1]).toContain(BONK); expect(urls[1]).not.toContain(USDC);
  });
  it('the token-info response used for evidence seeds the metadata cache (no extra call afterwards)', async () => {
    let metaCalls = 0; const f: any = async (u: string) => {
      const s = String(u);
      if (s.includes('/tokens/multi/')) { metaCalls++; return resp({ data: [] }); }
      if (s.endsWith('/info')) return resp({ data: { attributes: { name: 'Bonk', symbol: 'Bonk', decimals: 5, image_url: IMG('28600'), image: { large: IMG('28600') }, holders: {} } } });
      return resp({ data: [] });
    };
    const cg = new CoinGeckoClient({ apiKey: 'k', fetchImpl: f }); const ev = await cg.tokenEvidence(BONK);
    expect(ev.data!.imageUrl).toBe(IMG('28600')); const m = await cg.tokenMeta([BONK]); expect(m.data!.get(BONK)!.imageUrl).toBe(IMG('28600')); expect(metaCalls).toBe(0);
  });
  it('a CoinGecko outage degrades to no logo (initials) and never throws', async () => {
    const f: any = async () => resp({}, 500); const r = await new CoinGeckoClient({ apiKey: 'k', fetchImpl: f }).tokenMeta([SOL]);
    expect(r.data?.get(SOL)?.imageUrl).toBeUndefined();
  });
  it('splits large wallets into batches of 30 mints and caps one load at 60 lookups (the largest holdings come first)', async () => {
    const urls: string[] = []; const f: any = async (u: string) => { urls.push(String(u)); return resp({ data: [] }); };
    const mints = Array.from({ length: 65 }, (_, i) => `Mint${String(i).padStart(40, '0')}`); await new CoinGeckoClient({ apiKey: 'k', fetchImpl: f }).tokenMeta(mints);
    expect(urls).toHaveLength(2); expect(urls[0]!.split('/multi/')[1]!.split(',')).toHaveLength(30);
  });
  it('rejects unsafe, missing or non-CoinGecko image URLs', () => {
    expect(safeImageUrl(IMG('1'))).toBeTruthy(); expect(safeImageUrl('https://assets.geckoterminal.com/abc')).toBeTruthy();
    for (const bad of [undefined, null, 42, '', 'missing.png', 'http://coin-images.coingecko.com/x.png', 'https://evil.example/x.png', 'https://coingecko.com.evil.example/x.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'https://coin-images.coingecko.com/' + 'a'.repeat(400)])
      expect(safeImageUrl(bad), String(bad)).toBeUndefined();
  });
});

describe('consumer-friendly labels', () => {
  it('never exposes raw holding statuses', () => {
    expect(holdingStatus('direct_usdc')).toEqual(['ok', 'Ready to spend']); expect(holdingStatus('quoted')[1]).toBe('Can convert to USDC');
    for (const s of ['direct_usdc', 'direct', 'quoted', 'unquoted', 'unassessed', 'unpriced', 'dust', 'something_new']) expect(holdingStatus(s)[1], s).not.toMatch(/_|^[a-z]+$/);
  });
  it('turns internal exception codes into plain language', () => {
    for (const r of ['rpc_rejected:blockhash not found', 'onchain_error:custom 0x1', 'duplicate_payment_confirmed', 'additional_payment_separate_transfer', 'partial_or_mismatched_transfer', 'superseded:X', 'whatever']) expect(exceptionText(r), r).not.toMatch(/[a-z]+_[a-z_]+|:/);
    expect(exceptionText(null)).toBeNull();
  });
});

describe('portfolio propagates logos by mint', () => {
  it('each holding carries imageUrl (or null) and the API shape stays unchanged otherwise', async () => {
    const { analysePortfolio } = await import('@tally/adapters');
    const f: any = async (u: string) => {
      const s = String(u);
      if (s.includes('/tokens/multi/')) return resp({ data: [row(USDC, 'USDC', IMG('6319')), row(SOL, 'SOL', IMG('4128')), row(BONK, 'Bonk', 'missing.png')] });
      if (s.includes('/simple/token_price/solana')) return resp({ [SOL]: { usd: 150, last_updated_at: 1 }, [BONK]: { usd: 0.00002, last_updated_at: 1 } });
      return resp({ data: [] });
    };
    const cg = new CoinGeckoClient({ apiKey: 'k', fetchImpl: f });
    const rpc: any = { tokenBalances: async () => ({ balances: [{ mint: USDC, decimals: 6, amount: 5_000_000n }, { mint: BONK, decimals: 5, amount: 10_000_000_000n }], restricted: [] }), solBalance: async () => 2_000_000_000n };
    const jup: any = { build: async () => { throw new Error('no route'); } };
    const v = await analysePortfolio({ cg, rpc, jup }, 'Addr1111111111111111111111111111111111111111');
    const by = Object.fromEntries(v.holdings.map((h: any) => [h.mint, h]));
    expect(by[USDC].imageUrl).toBe(IMG('6319')); expect(by[SOL].imageUrl).toBe(IMG('4128')); expect(by[BONK].imageUrl).toBeNull(); expect(by[USDC].status).toBe('direct_usdc');
  });
});
