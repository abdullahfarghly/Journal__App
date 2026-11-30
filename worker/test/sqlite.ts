// Test helper: an in-memory SQLite with every migration applied, behind the same SqlDb shape as D1.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDb } from '../src/editions.ts';

const MIGRATIONS = new URL('../../db/migrations/', import.meta.url);

export function memoryDb(): SqlDb & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  for (const file of readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    raw.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }
  return {
    raw,
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        bind(...values: unknown[]) {
          const args = values as never[];
          return {
            first: async <T>() => (stmt.get(...args) as T | undefined) ?? null,
            all: async <T>() => ({ results: stmt.all(...args) as T[] }),
            run: async () => stmt.run(...args),
          };
        },
      };
    },
  };
}
