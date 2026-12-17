import { relative, resolve } from "node:path";
import { query, withTransaction } from "./db";
import { env } from "./env";
import { HttpError } from "./http";
import { getStorageSettings } from "./storage";
import { acquireStorageMigrationLock } from "./storage-lock";
import {
  cleanupStorageMigrationSources,
  copyStorageMigrationPlan,
  isSameStoragePath,
  isStoragePathInside,
  planDesktopStorageMigration,
  resolveAssetStorageUpdates,
  rollbackStorageMigrationCopies,
  StorageMigrationError,
  type AssetStorageRootRow,
  type DesktopStorageTargets,
  type StorageMigrationPlan
} from "./storage-migration";

export type DesktopStorageOverview = {
  assetRoot: string;
  workflowDir: string;
  generatedDir: string;
  generatedUsesDefaultSubdir: boolean;
  stats: {
    assetCount: number;
    assetBytes: number;
    workflowCount: number;
    workflowSnapshotCount: number;
    activeRuns: number;
  };
};

export type DesktopStorageMigrationResult = {
  overview: DesktopStorageOverview;
  migration: {
    from: {
      assetRoot: string;
      generatedDir: string;
      workflowDir: string;
    };
    to: {
      assetRoot: string;
      generatedDir: string;
      workflowDir: string;
    };
    filesMoved: number;
    bytesMoved: number;
    assetRecordsUpdated: number;
    workflowSnapshotsUpdated: number;
    warnings: string[];
  };
};

function assertDesktopStorageAvailable() {
  if (!env().NOVAFLOW_DESKTOP) throw new HttpError(404, "Not found");
}

function migrationHttpError(error: unknown, fallbackPrefix: string): HttpError {
  if (error instanceof HttpError) return error;
  if (error instanceof StorageMigrationError) return new HttpError(error.status, error.message);
  const detail = error instanceof Error ? error.message : String(error);
  return new HttpError(500, `${fallbackPrefix}：${detail}`);
}

export async function getDesktopStorageOverview(): Promise<DesktopStorageOverview> {
  assertDesktopStorageAvailable();
  const [settings, assetCounts, workflowCounts, activeRuns] = await Promise.all([
    getStorageSettings(true),
    query<{ count: number; bytes: string }>(
      "SELECT count(*)::int AS count, coalesce(sum(size_bytes), 0)::bigint AS bytes FROM assets"
    ),
    query<{ count: number; snapshots: number }>(
      "SELECT count(*)::int AS count, count(file_path)::int AS snapshots FROM workflows"
    ),
    query<{ count: number }>("SELECT count(*)::int AS count FROM runs WHERE status IN ('queued','running')")
  ]);
  return {
    assetRoot: settings.mediaRoot,
    workflowDir: settings.workflowDir,
    generatedDir: settings.generatedDir,
    generatedUsesDefaultSubdir: isSameStoragePath(settings.generatedDir, resolve(settings.mediaRoot, "generated")),
    stats: {
      assetCount: Number(assetCounts.rows[0]?.count || 0),
      assetBytes: Number(assetCounts.rows[0]?.bytes || 0),
      workflowCount: Number(workflowCounts.rows[0]?.count || 0),
      workflowSnapshotCount: Number(workflowCounts.rows[0]?.snapshots || 0),
      activeRuns: Number(activeRuns.rows[0]?.count || 0)
    }
  };
}

function computeWorkflowUpdates(
  rows: Array<{ id: string; file_path: string | null }>,
  plan: StorageMigrationPlan
): Array<{ id: string; filePath: string }> {
  if (!plan.workflowChanged) return [];
  const updates: Array<{ id: string; filePath: string }> = [];
  for (const row of rows) {
    if (!row.file_path || !isStoragePathInside(plan.previous.workflowDir, row.file_path)) continue;
    const relativePath = relative(plan.previous.workflowDir, row.file_path);
    if (!relativePath) continue;
    const filePath = resolve(plan.next.workflowDir, relativePath);
    if (!isSameStoragePath(filePath, row.file_path)) updates.push({ id: row.id, filePath });
  }
  return updates;
}

/**
 * Desktop-only migration: copies and verifies asset/workflow files, switches
 * DB storage roots and settings in one transaction, and only then removes the
 * old files. Web builds never expose the calling API.
 */
export async function migrateDesktopStorage(targets: DesktopStorageTargets): Promise<DesktopStorageMigrationResult> {
  assertDesktopStorageAvailable();
  const lock = await acquireStorageMigrationLock();
  try {
    const current = await getStorageSettings(true);
    let plan: StorageMigrationPlan;
    try {
      plan = planDesktopStorageMigration(current, targets);
    } catch (error) {
      throw migrationHttpError(error, "无法创建迁移计划");
    }

    const activeRuns = await query<{ count: number }>(
      "SELECT count(*)::int AS count FROM runs WHERE status IN ('queued','running')"
    );
    const activeCount = Number(activeRuns.rows[0]?.count || 0);
    if (activeCount > 0) {
      throw new HttpError(409, `还有 ${activeCount} 个正在运行或排队的任务，请等待任务结束后再迁移保存位置`);
    }

    const assetRows = await query<AssetStorageRootRow>(
      "SELECT id, storage_root, storage_path, thumbnail_path FROM assets"
    );
    const workflowRows = await query<{ id: string; file_path: string | null }>(
      "SELECT id, file_path FROM workflows WHERE file_path IS NOT NULL"
    );
    let assetUpdates: Array<{ id: string; storageRoot: string }>;
    let workflowUpdates: Array<{ id: string; filePath: string }>;
    try {
      assetUpdates = resolveAssetStorageUpdates(assetRows.rows, plan, resolve(env().STORAGE_DIR));
      workflowUpdates = computeWorkflowUpdates(workflowRows.rows, plan);
    } catch (error) {
      throw migrationHttpError(error, "无法迁移现有记录");
    }

    let copied: Awaited<ReturnType<typeof copyStorageMigrationPlan>>;
    try {
      copied = await copyStorageMigrationPlan(plan);
    } catch (error) {
      throw migrationHttpError(error, "文件迁移失败，原有文件未改动");
    }

    try {
      await withTransaction(async (client) => {
        for (const update of assetUpdates) {
          await client.query("UPDATE assets SET storage_root = $2 WHERE id = $1", [update.id, update.storageRoot]);
        }
        for (const update of workflowUpdates) {
          await client.query("UPDATE workflows SET file_path = $2 WHERE id = $1", [update.id, update.filePath]);
        }
        await client.query(
          `INSERT INTO app_settings (key, value, updated_at)
           VALUES ($1, $2::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [
            "storage",
            JSON.stringify({
              mediaRoot: plan.next.mediaRoot,
              workflowDir: plan.next.workflowDir,
              generatedDir: plan.next.generatedDir
            })
          ]
        );
      });
    } catch (error) {
      const rollback = await rollbackStorageMigrationCopies(copied).catch((rollbackError) => ({
        warnings: [String(rollbackError)]
      }));
      const prefix = rollback.warnings.length
        ? `写入新存储设置失败，文件回滚未完整完成（${rollback.warnings.join("；")}）`
        : "写入新存储设置失败，已回滚文件迁移";
      throw migrationHttpError(error, prefix);
    }

    const cleanup = await cleanupStorageMigrationSources(plan, copied);
    return {
      overview: await getDesktopStorageOverview(),
      migration: {
        from: {
          assetRoot: plan.previous.mediaRoot,
          generatedDir: plan.previous.generatedDir,
          workflowDir: plan.previous.workflowDir
        },
        to: {
          assetRoot: plan.next.mediaRoot,
          generatedDir: plan.next.generatedDir,
          workflowDir: plan.next.workflowDir
        },
        filesMoved: copied.files.length,
        bytesMoved: copied.bytesCopied,
        assetRecordsUpdated: assetUpdates.length,
        workflowSnapshotsUpdated: workflowUpdates.length,
        warnings: cleanup.warnings
      }
    };
  } finally {
    await lock.release().catch(() => undefined);
  }
}
