import { CoinGeckoClient, MainnetRpc, JupiterClient } from '@tally/adapters';
import { Connection } from '@solana/web3.js';
import { PublicKey } from '@solana/web3.js';

export interface Env {
  DB: D1Database;
  COINGECKO_API_KEY: string; JUPITER_API_KEY: string; HELIUS_API_KEY: string; PRIVY_APP_SECRET: string;
  PRIVY_APP_ID: string; ALLOWED_ORIGINS: string; APP_URL: string; SOLANA_NETWORK: string;
  MAINNET_RPC_URL?: string; JUPITER_DEXES?: string;
  PLAN_MONITOR?: string; FLOW_PAY?: string; FLOW_EARN_DEPOSIT?: string; FLOW_EARN_WITHDRAW?: string;
  EMERGENCY_STOP_PAY?: string; EMERGENCY_STOP_EARN_DEPOSIT?: string; EMERGENCY_STOP_EARN_WITHDRAW?: string;
}

export class HttpError extends Error { constructor(public status: number, public code: string, msg: string) { super(msg); } }
export const nowIso = () => new Date().toISOString();
export const addSeconds = (s: number, from = Date.now()) => new Date(from + s * 1000).toISOString();

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const randomId = (bytes = 24) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export const randomReference = () => new PublicKey(crypto.getRandomValues(new Uint8Array(32))).toBase58();
export async function sha256Hex(s: string | Uint8Array) {
  const d = await crypto.subtle.digest('SHA-256', typeof s === 'string' ? new TextEncoder().encode(s) : s.slice());
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Per-isolate singletons so caches (CoinGecko TTL cache, Jupiter rate-limit gate) survive across requests. */
interface Services { cg: CoinGeckoClient; jup: JupiterClient; rpc: MainnetRpc; connection: Connection; key: string }
let svc: Services | null = null;
export function services(env: Env): Services {
  const key = `${env.COINGECKO_API_KEY}|${env.JUPITER_API_KEY}|${env.HELIUS_API_KEY}|${env.MAINNET_RPC_URL ?? ''}|${env.JUPITER_DEXES ?? ''}`;
  if (svc && svc.key === key) return svc;
  const url = env.MAINNET_RPC_URL ?? `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(env.HELIUS_API_KEY)}`;
  svc = { key, cg: new CoinGeckoClient({ apiKey: env.COINGECKO_API_KEY }), jup: Object.assign(new JupiterClient(env.JUPITER_API_KEY), { dexes: env.JUPITER_DEXES || undefined }), rpc: new MainnetRpc(url), connection: new Connection(url, 'confirmed'), };
  return svc;
}
/** Test/proof hook: lets the CoinGecko dependency test disable the adapter at runtime. */
export function resetServices() { svc = null; }

export function allowedOrigins(env: Env): string[] { return env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean); }

export type Flow = 'pay' | 'earn_deposit' | 'earn_withdraw';
/** Validated flows ship ON; narrowly scoped emergency stops default inactive. A stop is per-flow, never global. */
export function assertFlow(env: Env, flow: Flow) {
  const on = { pay: env.FLOW_PAY, earn_deposit: env.FLOW_EARN_DEPOSIT, earn_withdraw: env.FLOW_EARN_WITHDRAW }[flow] ?? 'on';
  const stop = { pay: env.EMERGENCY_STOP_PAY, earn_deposit: env.EMERGENCY_STOP_EARN_DEPOSIT, earn_withdraw: env.EMERGENCY_STOP_EARN_WITHDRAW }[flow] ?? '0';
  if (on !== 'on' || stop === '1') throw new HttpError(503, 'FLOW_PAUSED', `This flow is paused for a specific, reported reason (${flow}). Other features are unaffected${flow === 'earn_deposit' ? '; withdrawals remain available' : ''}.`);
}

export async function audit(env: Env, actor: string | null, action: string, subject?: string, detail?: unknown) {
  await env.DB.prepare('INSERT INTO audit_events (at, actor, action, subject, detail) VALUES (?,?,?,?,?)')
    .bind(nowIso(), actor, action, subject ?? null, detail === undefined ? null : JSON.stringify(detail).slice(0, 1000)).run();
}

/** Fixed-window rate limit in D1: returns false when over limit. */
export async function rateLimit(env: Env, bucket: string, limit: number, windowSec = 60): Promise<boolean> {
  const w = Math.floor(Date.now() / 1000 / windowSec);
  await env.DB.prepare('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?,?,1) ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1').bind(bucket, w).run();
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE bucket=? AND window_start=?').bind(bucket, w).first<{ count: number }>();
  if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(w - 5).run();
  return (row?.count ?? 0) <= limit;
}

export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
