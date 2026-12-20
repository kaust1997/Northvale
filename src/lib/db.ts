import { Pool, PoolClient } from "pg";

declare global {
  var __nvPool: Pool | undefined;
}

export function pool(): Pool {
  if (!globalThis.__nvPool) {
    globalThis.__nvPool = new Pool({
      connectionString: process.env.DATABASE_URL ?? "postgres://nv:nv@localhost:5432/northvale",
      max: 10,
    });
  }
  return globalThis.__nvPool;
}

export async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool().query(text, params);
  return r.rows as T[];
}

export async function one<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

/** Run fn in a transaction. Rolls back on any thrown error. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

export type Db = Pick<PoolClient, "query">;
export const dbOrPool = (c?: Db): Db => c ?? pool();
