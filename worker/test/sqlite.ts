// Test helper: an in-memory SQLite with every migration applied, behind the same SqlDb shape as D1.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDb } from '../src/editions.ts';

const MIGRATIONS = new URL('../../db/migrations/', import.meta.url);

export function memoryDb(): SqlDb & { raw: DatabaseSync; failOn: { pattern: RegExp | null } } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  for (const file of readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    raw.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }
  const failOn: { pattern: RegExp | null } = { pattern: null };
  return {
    raw,
    failOn,
    async batch(statements) {
      // Like D1: the whole batch runs in one go, so no other caller can slip in between its statements.
      raw.exec('BEGIN');
      try {
        const out: unknown[] = [];
        for (const s of statements) out.push((s as unknown as { runSync: () => unknown }).runSync());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        bind(...values: unknown[]) {
          const args = values as never[];
          const runSync = () => {
            // Lets a test make one statement fail, to prove a half-written edition never appears.
            if (failOn.pattern?.test(sql)) throw new Error('simulated failure');
            return stmt.run(...args);
          };
          return {
            first: async <T>() => (stmt.get(...args) as T | undefined) ?? null,
            all: async <T>() => ({ results: stmt.all(...args) as T[] }),
            run: async () => runSync(),
            runSync,
          };
        },
      };
    },
  };
}
