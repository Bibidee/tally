/** Minimal D1Database-compatible shim over node:sqlite (real SQLite). Local tests/dev only; production uses Cloudflare D1. */
import { DatabaseSync } from 'node:sqlite';

class Stmt {
  private params: unknown[] = [];
  constructor(private db: DatabaseSync, readonly sql: string) {}
  bind(...p: unknown[]) { this.params = p.map(v => (v === undefined ? null : v)); return this; }
  private prep() { return this.db.prepare(this.sql); }
  async run() { const r: any = this.prep().run(...(this.params as any[])); return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  async all<T = unknown>() { const rows = this.prep().all(...(this.params as any[])) as T[]; return { success: true, results: rows.map(r => ({ ...r })), meta: { changes: 0 } }; }
  async first<T = unknown>(col?: string) { const row: any = this.prep().get(...(this.params as any[])); if (!row) return null; return (col ? row[col] : { ...row }) as T; }
  _exec() { return this.run(); }
}

export function createD1(): D1Database {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  const api = {
    prepare: (sql: string) => new Stmt(db, sql),
    exec: async (sql: string) => { db.exec(sql); return { count: 1, duration: 0 }; },
    batch: async (stmts: Stmt[]) => {
      db.exec('BEGIN'); try { const out = []; for (const s of stmts) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  return api as unknown as D1Database;
}
