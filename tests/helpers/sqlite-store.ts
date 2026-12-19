import { DatabaseSync } from 'node:sqlite';
import { ForgeSqlTrialStore } from '../../src/adapters/forge/sql.js';
import { MIGRATIONS } from '../../src/db/migrations/index.js';
import type { MigrationDriver } from '../../src/db/migrations/runner.js';

/**
 * Runs the real ForgeSqlTrialStore SQL against an in-process SQLite engine (node:sqlite), translating
 * the few MySQL-only constructs the adapter uses. This exercises the adapter's actual statements —
 * conditional inserts, guarded updates, REPLACE and ordering — instead of a hand-written fake.
 */
export function translateMySqlToSqlite(statement: string): string {
  let s = statement.replace(/INSERT\s+IGNORE\s+INTO/gi, 'INSERT OR IGNORE INTO');
  if (/^\s*CREATE\s+TABLE/i.test(s)) {
    const lines = s.split('\n');
    const kept: string[] = [];
    for (const line of lines) {
      const t = line.trim();
      if (/^INDEX\s+\w+\s*\(/i.test(t)) continue;
      const uniq = /^UNIQUE\s+INDEX\s+\w+\s*(\([^)]*\))\s*,?$/i.exec(t);
      if (uniq) {
        kept.push(`        UNIQUE ${uniq[1]}${t.endsWith(',') ? ',' : ''}`);
        continue;
      }
      kept.push(line);
    }
    s = kept.join('\n').replace(/,\s*\n(\s*)\)/g, '\n$1)');
  }
  return s;
}

export function createSqliteExecutor(db: DatabaseSync) {
  const norm = (params: unknown[]) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)) as Array<string | number | null>;
  return {
    async query<T>(statement: string, params: unknown[]): Promise<T[]> {
      return db.prepare(translateMySqlToSqlite(statement)).all(...norm(params)) as T[];
    },
    async update(statement: string, params: unknown[]): Promise<number> {
      const res = db.prepare(translateMySqlToSqlite(statement)).run(...norm(params));
      return Number(res.changes);
    },
  };
}

export function createSqliteStore(): { store: ForgeSqlTrialStore; db: DatabaseSync } {
  const db = new DatabaseSync(':memory:');
  const applied: string[] = [];
  const queued = new Map<string, string>();
  const driver: MigrationDriver = {
    async initialize() {},
    enqueue(name, statement) {
      queued.set(name, statement);
      return driver;
    },
    async list() {
      return applied.map((name) => ({ name }));
    },
    async run() {
      const out: string[] = [];
      for (const [name, stmt] of queued) {
        if (applied.includes(name)) continue;
        db.exec(translateMySqlToSqlite(stmt));
        applied.push(name);
        out.push(name);
      }
      return out;
    },
  };
  for (const m of MIGRATIONS) {
    db.exec(translateMySqlToSqlite(m.statement));
    applied.push(m.name);
  }
  const store = new ForgeSqlTrialStore({ executor: createSqliteExecutor(db), migrationDriver: driver });
  return { store, db };
}
