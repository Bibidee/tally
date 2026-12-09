import { makePrivyVerifier, fetchPrivyUser } from '@tally/adapters';
import { PublicKey } from '@solana/web3.js';
import { Env, HttpError, nowIso, addSeconds, randomId, sha256Hex, allowedOrigins, audit } from './lib';

export interface Principal { id: string; kind: 'privy' | 'wallet'; addresses: string[] }

let verifier: ReturnType<typeof makePrivyVerifier> | null = null; let verifierApp = '';
const getVerifier = (env: Env) => { if (!verifier || verifierApp !== env.PRIVY_APP_ID) { verifier = makePrivyVerifier(env.PRIVY_APP_ID); verifierApp = env.PRIVY_APP_ID; } return verifier; };

async function ensureUser(env: Env, id: string, kind: 'privy' | 'wallet') {
  const t = nowIso();
  await env.DB.prepare('INSERT INTO users (id, kind, created_at, last_seen_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at').bind(id, kind, t, t).run();
}
async function linkedAddresses(env: Env, userId: string): Promise<string[]> {
  const r = await env.DB.prepare('SELECT address FROM wallet_links WHERE user_id=? ORDER BY verified_at').bind(userId).all<{ address: string }>(); return r.results.map(x => x.address);
}

/** Resolve the caller: a verified Privy access token, or an opaque signed-challenge session. Never trusts client-claimed addresses. */
export async function authenticate(env: Env, req: Request): Promise<Principal | null> {
  const h = req.headers.get('authorization'); if (!h?.startsWith('Bearer ')) return null; const token = h.slice(7).trim(); if (!token) return null;
  if (token.split('.').length === 3) {
    let id: string; try { id = `privy:${(await getVerifier(env)(token)).userId}`; } catch { throw new HttpError(401, 'BAD_TOKEN', 'Sign-in token is invalid or expired.'); }
    await ensureUser(env, id, 'privy'); return { id, kind: 'privy', addresses: await linkedAddresses(env, id) };
  }
  const row = await env.DB.prepare('SELECT user_id, expires_at, origin FROM sessions WHERE token_hash=?').bind(await sha256Hex(token)).first<{ user_id: string; expires_at: string; origin: string }>();
  if (!row || row.expires_at < nowIso()) throw new HttpError(401, 'SESSION_EXPIRED', 'Session expired; sign in again.');
  const origin = req.headers.get('origin'); if (origin && origin !== row.origin) throw new HttpError(401, 'ORIGIN_MISMATCH', 'Session is bound to a different origin.');
  return { id: row.user_id, kind: 'wallet', addresses: await linkedAddresses(env, row.user_id) };
}
export const requireAuth = async (env: Env, req: Request): Promise<Principal> => { const p = await authenticate(env, req); if (!p) throw new HttpError(401, 'AUTH_REQUIRED', 'Sign in to continue.'); return p; };

/** After Privy login: refresh the user's Solana wallets from Privy server-side (not from client claims). */
export async function syncPrivyWallets(env: Env, p: Principal): Promise<string[]> {
  if (p.kind !== 'privy') return p.addresses;
  const wallets = await fetchPrivyUser(env.PRIVY_APP_ID, env.PRIVY_APP_SECRET, p.id.slice('privy:'.length));
  const t = nowIso();
  for (const w of wallets) {
    try { new PublicKey(w.address); } catch { continue; }
    await env.DB.prepare("INSERT INTO wallet_links (user_id, address, source, verified_at) VALUES (?,?,?,?) ON CONFLICT(user_id,address) DO UPDATE SET verified_at=excluded.verified_at")
      .bind(p.id, w.address, w.client === 'privy' ? 'privy_embedded' : 'privy_linked', t).run();
  }
  return linkedAddresses(env, p.id);
}

export function challengeMessage(address: string, nonce: string, origin: string, issued: string, expires: string) {
  return `TALLY wants you to sign in with your Solana account:\n${address}\n\nThis request does not move funds or grant spending permission.\n\nNonce: ${nonce}\nOrigin: ${origin}\nIssued At: ${issued}\nExpires At: ${expires}`;
}

export async function createChallenge(env: Env, req: Request, address: string) {
  const origin = req.headers.get('origin') ?? ''; if (!allowedOrigins(env).includes(origin)) throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Origin is not allowed.');
  try { new PublicKey(address); } catch { throw new HttpError(400, 'BAD_ADDRESS', 'Invalid Solana address.'); }
  const nonce = randomId(18); const issued = nowIso(); const expires = addSeconds(300); const message = challengeMessage(address, nonce, origin, issued, expires);
  await env.DB.prepare('INSERT INTO auth_challenges (nonce, address, origin, message, expires_at) VALUES (?,?,?,?,?)').bind(nonce, address, origin, message, expires).run();
  return { nonce, message, expiresAt: expires };
}

export async function verifyEd25519(address: string, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('raw', new PublicKey(address).toBytes().slice(), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, signature.slice(), message.slice());
  } catch { return false; }
}

export async function verifyChallenge(env: Env, req: Request, a: { nonce: string; address: string; signature: string }) {
  const origin = req.headers.get('origin') ?? '';
  const c = await env.DB.prepare('SELECT * FROM auth_challenges WHERE nonce=?').bind(a.nonce).first<{ address: string; origin: string; message: string; expires_at: string; used_at: string | null }>();
  if (!c || c.used_at || c.expires_at < nowIso() || c.address !== a.address || c.origin !== origin) throw new HttpError(401, 'BAD_CHALLENGE', 'Challenge is invalid, used, expired, or for a different address/origin.');
  const sig = Uint8Array.from(atob(a.signature), ch => ch.charCodeAt(0));
  if (!(await verifyEd25519(a.address, new TextEncoder().encode(c.message), sig))) throw new HttpError(401, 'BAD_SIGNATURE', 'Signature does not match the wallet address.');
  const used = await env.DB.prepare('UPDATE auth_challenges SET used_at=? WHERE nonce=? AND used_at IS NULL').bind(nowIso(), a.nonce).run();
  if (!used.meta.changes) throw new HttpError(401, 'BAD_CHALLENGE', 'Challenge already used.');
  const userId = `wallet:${a.address}`; await ensureUser(env, userId, 'wallet');
  await env.DB.prepare("INSERT INTO wallet_links (user_id, address, source, verified_at) VALUES (?,?, 'external_signed', ?) ON CONFLICT(user_id,address) DO UPDATE SET verified_at=excluded.verified_at").bind(userId, a.address, nowIso()).run();
  const token = randomId(32); await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, origin, address, created_at, expires_at) VALUES (?,?,?,?,?,?)')
    .bind(await sha256Hex(token), userId, origin, a.address, nowIso(), addSeconds(24 * 3600)).run();
  await audit(env, userId, 'auth.wallet_session', a.address);
  return { token, expiresAt: addSeconds(24 * 3600), userId };
}
