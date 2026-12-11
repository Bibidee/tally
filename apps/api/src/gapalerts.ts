import { decideAlerts, type Baseline, type Confidence, type OpenAlert, type WatchItem, type AlertKind } from '@tally/engine';
import { Env, nowIso, randomId, audit } from './lib';

/** Reopening within this window is silent (the alert shows as open again, but no new notification): stops price flicker from spamming. */
export const REOPEN_QUIET_MS = 2 * 3600_000;

interface AlertRow { id: string; dedupe_key: string; kind: AlertKind; state: 'open' | 'resolved'; resolved_at: string | null; data_json: string | null; notification_id: string | null }

/**
 * Apply the pure alert decision to this ONE user's rows. Idempotent and safe to run concurrently (page load and cron):
 * the (user_id, dedupe_key) unique key means an alert is raised once, and only the writer whose upsert changed a row notifies.
 * Alerts only ever produce in-app notifications. Nothing here touches funds, wallets or transactions.
 */
export async function syncAlerts(env: Env, userId: string, d: { confidence: Confidence; items: WatchItem[]; tracked: Set<string>; money: (m: bigint) => string }) {
  const rows = (await env.DB.prepare('SELECT id, dedupe_key, kind, state, resolved_at, data_json, notification_id FROM plan_alerts WHERE user_id=?').bind(userId).all<AlertRow>()).results;
  const base = new Map<string, Baseline>(); for (const b of (await env.DB.prepare('SELECT subject_key, status, ref_ratio_bps FROM plan_baselines WHERE user_id=?').bind(userId).all<any>()).results) base.set(b.subject_key, { status: b.status, refRatioBps: b.ref_ratio_bps });
  const open: OpenAlert[] = rows.filter(r => r.state === 'open').map(r => ({ dedupeKey: r.dedupe_key, kind: r.kind, data: r.data_json ? JSON.parse(r.data_json) : null }));
  const dec = decideAlerts({ ...d, open, baselines: base });
  const t = nowIso(); const by = new Map(rows.map(r => [r.dedupe_key, r])); let raised = 0; let resolved = 0;
  for (const s of dec.raise) {
    const ex = by.get(s.dedupeKey);
    if (ex?.state === 'open') { await env.DB.prepare("UPDATE plan_alerts SET severity=?, title=?, body=?, data_json=?, last_seen_at=? WHERE id=? AND state='open'").bind(s.severity, s.title, s.body, JSON.stringify(s.data), t, ex.id).run(); continue; }
    const id = ex?.id ?? randomId(12);
    const r = await env.DB.prepare(`INSERT INTO plan_alerts (id, user_id, dedupe_key, kind, subject_type, subject_id, severity, title, body, data_json, state, raised_count, first_seen_at, last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'open', 1, ?, ?)
      ON CONFLICT(user_id, dedupe_key) DO UPDATE SET state='open', severity=excluded.severity, title=excluded.title, body=excluded.body, data_json=excluded.data_json, last_seen_at=excluded.last_seen_at, resolved_at=NULL, resolved_reason=NULL, raised_count=plan_alerts.raised_count+1
      WHERE plan_alerts.state='resolved'`).bind(id, userId, s.dedupeKey, s.kind, s.subjectType, s.subjectId, s.severity, s.title, s.body, JSON.stringify(s.data), t, t).run();
    if (!r.meta.changes) continue; // a concurrent evaluation already raised it
    raised++;
    const quiet = ex?.resolved_at && Date.now() - Date.parse(ex.resolved_at) < REOPEN_QUIET_MS; if (quiet) continue;
    const nid = `gap-${randomId(10)}`;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO notification_events (id, user_id, kind, title, body, created_at, dedupe_key) VALUES (?,?,?,?,?,?,?)').bind(nid, userId, 'gap_alert', s.title, s.body, t, s.dedupeKey),
      env.DB.prepare('UPDATE plan_alerts SET notification_id=? WHERE user_id=? AND dedupe_key=?').bind(nid, userId, s.dedupeKey),
    ]);
  }
  for (const r of dec.resolve) {
    const x = await env.DB.prepare("UPDATE plan_alerts SET state='resolved', resolved_at=?, resolved_reason=? WHERE user_id=? AND dedupe_key=? AND state='open'").bind(t, r.reason, userId, r.dedupeKey).run();
    if (x.meta.changes) { resolved++; await env.DB.prepare('UPDATE notification_events SET resolved_at=? WHERE user_id=? AND dedupe_key=? AND resolved_at IS NULL').bind(t, userId, r.dedupeKey).run(); }
  }
  if (dec.baselines.size) await env.DB.batch([...dec.baselines].map(([k, b]) => env.DB.prepare('INSERT INTO plan_baselines (user_id, subject_key, status, ref_ratio_bps, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, subject_key) DO UPDATE SET status=excluded.status, ref_ratio_bps=excluded.ref_ratio_bps, updated_at=excluded.updated_at').bind(userId, k, b.status, b.refRatioBps, t)));
  // forget baselines of subjects that are gone
  const gone = [...base.keys()].filter(k => !d.tracked.has(k)); for (const k of gone) await env.DB.prepare('DELETE FROM plan_baselines WHERE user_id=? AND subject_key=?').bind(userId, k).run();
  if (raised || resolved) await audit(env, userId, 'plan.alerts', undefined, { raised, resolved });
  return { skipped: dec.skipped, raised, resolved };
}

export async function listAlerts(env: Env, userId: string) {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const r = await env.DB.prepare("SELECT id, dedupe_key, kind, subject_type, subject_id, severity, title, body, state, first_seen_at, last_seen_at, resolved_at, resolved_reason FROM plan_alerts WHERE user_id=? AND (state='open' OR resolved_at > ?) ORDER BY state, last_seen_at DESC LIMIT 50").bind(userId, since).all<any>();
  return r.results.map(a => ({ id: a.id, kind: a.kind, subjectType: a.subject_type, subjectId: a.subject_id, severity: a.severity, title: a.title, body: a.body, state: a.state, firstSeenAt: a.first_seen_at, lastSeenAt: a.last_seen_at, resolvedAt: a.resolved_at, resolvedReason: a.resolved_reason }));
}

/** Bounded scheduled coverage monitor. `evaluate` is the same planFor the page uses, so cached market data and portfolio analysis are reused. */
export const MONITOR_USERS_PER_TICK = 2; export const MONITOR_MIN_INTERVAL_MS = 25 * 60_000; export const MONITOR_ACTIVE_WINDOW_MS = 14 * 86_400_000;
export async function monitorCoverage(env: Env, evaluate: (userId: string, addresses: string[], currency: string) => Promise<unknown>, limit = MONITOR_USERS_PER_TICK) {
  if (env.PLAN_MONITOR === 'off') return { checked: 0, skipped: 'disabled' };
  const now = Date.now(); const active = new Date(now - MONITOR_ACTIVE_WINDOW_MS).toISOString(); const due = new Date(now - MONITOR_MIN_INTERVAL_MS).toISOString();
  const users = (await env.DB.prepare(`SELECT u.id FROM users u LEFT JOIN plan_monitor m ON m.user_id=u.id
    WHERE u.last_seen_at > ? AND (m.last_checked_at IS NULL OR m.last_checked_at < ?)
      AND (EXISTS (SELECT 1 FROM bills b WHERE b.user_id=u.id AND b.archived_at IS NULL AND b.paid_at IS NULL) OR EXISTS (SELECT 1 FROM goals g WHERE g.user_id=u.id AND g.state='active'))
    ORDER BY COALESCE(m.last_checked_at, '') LIMIT ?`).bind(active, due, limit).all<{ id: string }>()).results;
  let checked = 0;
  for (const u of users) {
    // touch first: a user whose check fails cannot starve the rotation
    await env.DB.prepare("INSERT INTO plan_monitor (user_id, last_checked_at, last_result) VALUES (?,?, 'started') ON CONFLICT(user_id) DO UPDATE SET last_checked_at=excluded.last_checked_at, last_result='started'").bind(u.id, nowIso()).run();
    let result = 'ok';
    try {
      const addr = (await env.DB.prepare('SELECT address FROM wallet_links WHERE user_id=? ORDER BY verified_at LIMIT 3').bind(u.id).all<{ address: string }>()).results.map(r => r.address);
      const cur = (await env.DB.prepare('SELECT currency FROM preferences WHERE user_id=?').bind(u.id).first<{ currency: string }>())?.currency ?? 'usd';
      await evaluate(u.id, addr, cur); checked++;
    } catch (e) { result = `error: ${(e as Error).message.slice(0, 80)}`; }
    await env.DB.prepare('UPDATE plan_monitor SET last_result=? WHERE user_id=?').bind(result, u.id).run();
  }
  return { checked, candidates: users.length };
}
