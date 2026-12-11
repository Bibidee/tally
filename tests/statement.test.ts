import { describe, it, expect, beforeAll } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
import { createHarness } from '../apps/api/dev/harness';
import { csvCell, csvRow, HEADER } from '../apps/api/src/statement';
import { MAINNET } from '@tally/contracts';

type H = Awaited<ReturnType<typeof createHarness>>;
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
async function login(h: H) {
  const kp = Keypair.generate(); const address = kp.publicKey.toBase58();
  const ch = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address } })).json() as any;
  const body = await (await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address, signature: b64(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))) } })).json() as any;
  return { address, auth: { authorization: `Bearer ${body.token}` }, userId: `wallet:${address}` };
}
const parse = (csv: string) => { const rows: string[][] = []; let cur: string[] = [], f = '', q = false; const s = csv.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) { const ch = s[i]!; if (q) { if (ch === '"' && s[i + 1] === '"') { f += '"'; i++; } else if (ch === '"') q = false; else f += ch; } else if (ch === '"') q = true; else if (ch === ',') { cur.push(f); f = ''; } else if (ch === '\r') { /* skip */ } else if (ch === '\n') { cur.push(f); rows.push(cur); cur = []; f = ''; } else f += ch; }
  return rows; };

describe('csv cells cannot carry spreadsheet formulas', () => {
  it('neutralises every formula trigger, including after whitespace and hidden characters', () => {
    for (const t of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '|calc', '%x', ' =HYPERLINK("http://evil","x")', '​=1', '\t=1', '\r=1']) expect(csvCell(t).replace(/^"/, '')).toMatch(/^'/);
  });
  it('leaves ordinary text alone and quotes commas, quotes and newlines', () => {
    expect(csvCell('Logo design')).toBe('Logo design'); expect(csvCell('a,b')).toBe('"a,b"'); expect(csvCell('say "hi"')).toBe('"say ""hi"""'); expect(csvCell('line1\nline2')).toBe('line1 line2');
    expect(csvCell(null)).toBe(''); expect(csvRow(['x', '=y'])).toBe("x,'=y");
  });
});

describe('GET /v1/activity/export', () => {
  let h: H; let u: Awaited<ReturnType<typeof login>>; let other: Awaited<ReturnType<typeof login>>;
  const att = (id: string, kind: string, payer: string, state: string, iso: string, sig: string | null, extra: any = {}) => h.DB.prepare('INSERT INTO payment_attempts (id,kind,invoice_id,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,signature,created_at,expires_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, kind, extra.inv ?? null, payer, JSON.stringify({ inputMint: extra.mint ?? MAINNET.usdc.mint }), 'm', 'd', 'bh', 1, state, sig, iso, iso, iso).run();
  const rc = (sig: string, id: string, kind: string, commitment: string, bt: number, vals: any) => h.DB.prepare('INSERT INTO transaction_receipts (signature,attempt_id,kind,commitment,slot,block_time,fee_lamports,recipient_delta_base,asset_delta_base,share_delta_base,verified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(sig, id, kind, commitment, 100, bt, vals.fee ?? '80000', vals.rec ?? null, vals.asset ?? null, vals.share ?? null, 'x').run();
  beforeAll(async () => {
    h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); u = await login(h); other = await login(h);
    // 250 verified earn deposits across two days (more than the 100 the Activity list shows), plus unverified and foreign rows
    for (let k = 0; k < 250; k++) { const day = k < 125 ? '2026-12-10' : '2026-12-11'; const iso = `${day}T10:${String(Math.floor(k / 60) % 60).padStart(2, '0')}:${String(k % 60).padStart(2, '0')}.000Z`; const sig = `SIG${String(k).padStart(4, '0')}`; await att(`a${k}`, 'earn_deposit', u.address, 'finalized', iso, sig); await rc(sig, `a${k}`, 'earn_deposit', 'finalized', Math.floor(Date.parse(iso) / 1000), { asset: '-100000', share: '93211' }); }
    await att('prep1', 'earn_deposit', u.address, 'simulated', '2026-12-11T11:00:00.000Z', null);
    await att('foreign1', 'earn_deposit', other.address, 'finalized', '2026-12-11T11:00:00.000Z', 'FOREIGN'); await rc('FOREIGN', 'foreign1', 'earn_deposit', 'finalized', 1797000000, { asset: '-1', share: '1' });
    await h.DB.prepare("INSERT INTO invoices (id,user_id,title,recipient,mint,mode,usdc_base,reference,state,expires_at,created_at,updated_at) VALUES ('inv1',?,?,?,?,'usdc_fixed','100000','ref1','confirmed','2999-01-01','2026-12-11T12:00:00.000Z','2026-12-11T12:00:00.000Z')").bind(other.userId, '=HYPERLINK("http://evil.example","Click")', other.address, MAINNET.usdc.mint).run();
    await att('pay1', 'payment', u.address, 'finalized', '2026-12-11T12:00:00.000Z', 'PAYSIG', { inv: 'inv1', mint: MAINNET.wsol.mint }); await rc('PAYSIG', 'pay1', 'payment', 'finalized', Math.floor(Date.parse('2026-12-11T12:00:00.000Z') / 1000), { rec: '100000', fee: '11677' });
  });
  const get = (qs: string, a = u) => h.call(`/v1/activity/export${qs}`, { headers: a.auth });
  it('requires sign-in', async () => { expect((await h.call('/v1/activity/export')).status).toBe(401); });
  it('includes ALL verified records of the user (251), not the latest 100, and nobody else\'s', async () => {
    const r = await get(''); expect(r.status).toBe(200); expect(r.headers.get('content-type')).toContain('text/csv'); expect(r.headers.get('content-disposition')).toContain('attachment');
    const rows = parse(await r.text()); expect(rows[0]).toEqual(HEADER); expect(rows.length - 1).toBe(251); expect(rows.some(x => x.includes('FOREIGN'))).toBe(false);
    expect(new Set(rows.slice(1).map(x => x[10])).size).toBe(251); // every signature exactly once
  });
  it('date filter is inclusive of the end day; kind and status filters work', async () => {
    expect(parse(await (await get('?from=2026-12-10&to=2026-12-10')).text()).length - 1).toBe(125);
    expect(parse(await (await get('?from=2026-12-11&to=2026-12-11&kind=payment')).text()).length - 1).toBe(1);
    expect(parse(await (await get('?from=2026-12-11&to=2026-12-11&kind=earn_deposit')).text()).length - 1).toBe(125);
    const all = parse(await (await get('?status=all')).text()); expect(all.length - 1).toBe(252); expect(all.find(x => x[13] === 'prep1')![3]).toBe('simulated');
  });
  it('rows carry amounts, fees, status, signature, explorer link; hostile titles are neutralised', async () => {
    const rows = parse(await (await get('?kind=payment')).text()); const x = rows[1]!;
    expect(x.slice(1, 10)).toEqual(['Payment', 'out', 'finalized', '0.100000', 'SOL', '', '', '0.000011677', "'=HYPERLINK(\"http://evil.example\",\"Click\")"]);
    expect(x[10]).toBe('PAYSIG'); expect(x[11]).toBe(MAINNET.explorer('PAYSIG'));
    const earn = parse(await (await get('?kind=earn_deposit&from=2026-12-10&to=2026-12-10')).text())[1]!; expect(earn.slice(1, 9)).toEqual(['Earn deposit', 'out', 'finalized', '0.100000', '', '-0.100000', '93211'.length ? '0.093211' : '', '0.000080000']);
    for (const row of rows.concat([earn])) for (const cell of row) expect(cell).not.toMatch(/^[=+@|%]/);
  });
  it('rejects bad dates and ranges', async () => {
    expect((await get('?from=2026-13-40')).status).toBe(400); expect((await get('?from=nope')).status).toBe(400); expect((await get('?from=2026-12-11&to=2026-12-01')).status).toBe(400); expect((await get('?kind=bogus')).status).toBe(400);
  });
});
