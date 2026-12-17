import { getPool } from "./db";
import { env } from "./env";
import { HttpError } from "./http";

// Shared advisory lock used only by the desktop storage migration. Web builds
// bypass the wrapper entirely, so their request path is unchanged.
const STORAGE_MIGRATION_LOCK_ID = 1313321812;

/**
 * Desktop-only guard for routes that write asset files or workflow snapshots.
 * A shared transaction-level advisory lock makes migration's exclusive lock
 * wait-free: while migration is active, new writes are rejected with 409.
 */
export async function withStorageMutationAccess<T>(fn: () => Promise<T>): Promise<T> {
  if (!env().NOVAFLOW_DESKTOP) return fn();
  const client = await getPool().connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const lock = await client.query<{ ok: boolean }>(
      "SELECT pg_try_advisory_xact_lock_shared($1::bigint) AS ok",
      [STORAGE_MIGRATION_LOCK_ID]
    );
    if (!lock.rows[0]?.ok) {
      throw new HttpError(409, "存储位置正在迁移，请稍后再试");
    }
    const value = await fn();
    await client.query("COMMIT");
    transactionOpen = false;
    return value;
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type StorageMigrationLock = {
  release: () => Promise<void>;
};

/**
 * Acquires the exclusive session-level migration lock on a dedicated pool
 * connection and keeps it until release(). Concurrent migrations fail fast.
 */
export async function acquireStorageMigrationLock(): Promise<StorageMigrationLock> {
  const client = await getPool().connect();
  let acquired = false;
  try {
    const lock = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1::bigint) AS ok", [
      STORAGE_MIGRATION_LOCK_ID
    ]);
    if (!lock.rows[0]?.ok) {
      throw new HttpError(409, "已有存储位置迁移正在进行，请稍候再试");
    }
    acquired = true;
  } catch (error) {
    try {
      if (acquired) await client.query("SELECT pg_advisory_unlock($1::bigint)", [STORAGE_MIGRATION_LOCK_ID]);
    } catch {
      // Ignore unlock failure while propagating the original error.
    }
    client.release();
    throw error;
  }
  return {
    async release() {
      try {
        if (acquired) {
          acquired = false;
          await client.query("SELECT pg_advisory_unlock($1::bigint)", [STORAGE_MIGRATION_LOCK_ID]);
        }
      } finally {
        client.release();
      }
    }
  };
}
