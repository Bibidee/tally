/**
 * Local harness: runs the real Hono app in Node (so provider calls honour the sandbox egress proxy) with a real
 * D1 engine from Miniflare. Used by integration tests and `npm run dev:node`. Not used in production (Workers).
 */
import { createD1 } from './d1-shim';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { app } from '../src/index';
import type { Env } from '../src/lib';

export async function createHarness(overrides: Partial<Env> = {}) {
  const DB = createD1();
  const dir = new URL('../../../migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter(n => n.endsWith('.sql')).sort()) await DB.exec(readFileSync(new URL(f, dir), 'utf8').replace(/--[^\n]*/g, '').replace(/PRAGMA[^;]*;/g, ''));
  const env = { DB, COINGECKO_API_KEY: process.env.COINGECKO_API_KEY ?? '', JUPITER_API_KEY: process.env.JUPITER_API_KEY ?? '', HELIUS_API_KEY: process.env.HELIUS_API_KEY ?? '', PRIVY_APP_SECRET: process.env.PRIVY_APP_SECRET ?? '',
    PRIVY_APP_ID: process.env.PRIVY_APP_ID ?? 'test-app', ALLOWED_ORIGINS: 'http://localhost:3000', APP_URL: 'http://localhost:3000', SOLANA_NETWORK: 'mainnet-beta', ...overrides } as unknown as Env;
  const call = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers); if (!headers.has('origin')) headers.set('origin', 'http://localhost:3000'); if (init.json !== undefined) headers.set('content-type', 'application/json');
    return app.fetch(new Request(`http://api.local${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body }), env);
  };
  const serve = (port: number): Promise<Server> => new Promise(res => {
    const s = createServer(async (rq, rs) => {
      const chunks: Buffer[] = []; for await (const c of rq) chunks.push(c as Buffer);
      const r = await app.fetch(new Request(`http://localhost:${port}${rq.url}`, { method: rq.method, headers: rq.headers as any, body: ['GET', 'HEAD'].includes(rq.method!) ? undefined : Buffer.concat(chunks) }), env);
      rs.writeHead(r.status, Object.fromEntries(r.headers)); rs.end(Buffer.from(await r.arrayBuffer()));
    }); s.listen(port, () => res(s));
  });
  return { env, DB, call, serve, close: async () => undefined };
}
