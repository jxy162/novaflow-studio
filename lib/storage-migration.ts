import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  rmdir,
  stat,
  unlink,
  utimes
} from "node:fs/promises";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import type { StorageSettings } from "./storage";

export class StorageMigrationError extends Error {
  constructor(
    public status: 400 | 409 | 500,
    message: string
  ) {
    super(message);
    this.name = "StorageMigrationError";
  }
}

export type DesktopStorageTargets = {
  assetRoot: string;
  workflowDir: string;
};

export type StorageMigrationOperationKind = "uploads" | "thumbnails" | "generated" | "workflow";

export type StorageMigrationOperation = {
  kind: StorageMigrationOperationKind;
  label: string;
  source: string;
  destination: string;
};

export type StorageMigrationPlan = {
  assetChanged: boolean;
  workflowChanged: boolean;
  previous: StorageSettings;
  next: StorageSettings;
  operations: StorageMigrationOperation[];
};

export type StorageCopiedFile = {
  kind: StorageMigrationOperationKind;
  source: string;
  destination: string;
  relativePath: string;
  size: number;
  sourceMtimeMs: number;
  sourceIno: number;
  sourceDev: number;
  destinationIno: number;
  destinationDev: number;
  destinationSize: number;
};

export type StorageMigrationCopyHooks = {
  onBeforeCopyFile?: (file: StorageCopiedFile, index: number, total: number) => void | Promise<void>;
};

export type StorageMigrationCopyResult = {
  files: StorageCopiedFile[];
  operationStates: Array<{
    kind: StorageMigrationOperationKind;
    source: string;
    destination: string;
    destinationExisted: boolean;
  }>;
  targetRoots: Array<{ root: string; existed: boolean }>;
  bytesCopied: number;
};

type WalkedTree = {
  files: Array<{ relativePath: string; size: number; mode: number; mtimeMs: number; ino: number; dev: number }>;
  directories: string[];
};

function comparablePath(value: string): string {
  const resolved = resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isSameStoragePath(a: string, b: string): boolean {
  return comparablePath(a) === comparablePath(b);
}

/** True when child is parent itself or resides anywhere below it. */
export function isStoragePathInside(parent: string, child: string): boolean {
  const rel = relative(comparablePath(parent), comparablePath(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function normalizeTargetPath(value: string, label: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) throw new StorageMigrationError(400, `${label}不能为空`);
  if (trimmed.includes("\0")) throw new StorageMigrationError(400, `${label}包含非法字符`);
  if (!isAbsolute(trimmed)) throw new StorageMigrationError(400, `${label}必须是绝对路径`);
  const resolved = resolve(trimmed);
  if (parse(resolved).root === resolved) {
    throw new StorageMigrationError(400, `${label}不能直接使用磁盘根目录，请选择独立的文件夹`);
  }
  return resolved;
}

function normalizeForRelative(value: string): string {
  return value.replaceAll("\\", "/");
}

/**
 * Builds a desktop-only migration plan. It does not touch the filesystem; the
 * returned operations describe exactly which directory trees must be moved.
 */
export function planDesktopStorageMigration(current: StorageSettings, targets: DesktopStorageTargets): StorageMigrationPlan {
  const assetRoot = normalizeTargetPath(targets.assetRoot, "资产库内容保存位置");
  const workflowDir = normalizeTargetPath(targets.workflowDir, "工作流保存位置");
  const assetChanged = !isSameStoragePath(assetRoot, current.mediaRoot);
  const workflowChanged = !isSameStoragePath(workflowDir, current.workflowDir);
  if (!assetChanged && !workflowChanged) {
    throw new StorageMigrationError(400, "保存位置没有变化，无需迁移");
  }

  const currentManagedAssetDirs = [
    resolve(current.mediaRoot, "uploads"),
    resolve(current.mediaRoot, "thumbnails"),
    resolve(current.generatedDir)
  ];
  if (
    currentManagedAssetDirs.some(
      (directory) =>
        isStoragePathInside(directory, current.workflowDir) || isStoragePathInside(current.workflowDir, directory)
    )
  ) {
    throw new StorageMigrationError(
      400,
      "当前工作流目录与上传、缩略图或生成内容目录存在包含关系，无法安全自动迁移；请先把工作流目录与资产目录调整为互不包含的独立文件夹后再试"
    );
  }

  if (
    assetChanged &&
    workflowChanged &&
    (isStoragePathInside(assetRoot, workflowDir) || isStoragePathInside(workflowDir, assetRoot))
  ) {
    throw new StorageMigrationError(400, "资产库位置与工作流位置不能相同或相互包含，请选择两个独立的文件夹");
  }

  if (assetChanged) {
    if (isSameStoragePath(current.generatedDir, current.mediaRoot)) {
      throw new StorageMigrationError(400, "当前生成目录与资产库根目录相同，无法自动拆分迁移；请先在高级存储设置中把生成目录设为资产库下的 generated 子目录");
    }
    if (isStoragePathInside(current.mediaRoot, current.generatedDir)) {
      const generatedRelative = normalizeForRelative(relative(current.mediaRoot, current.generatedDir));
      if (
        generatedRelative === "" ||
        generatedRelative === "uploads" ||
        generatedRelative.startsWith("uploads/") ||
        generatedRelative === "thumbnails" ||
        generatedRelative.startsWith("thumbnails/")
      ) {
        throw new StorageMigrationError(400, "当前生成目录与上传或缩略图目录重叠，无法安全迁移，请先调整生成目录");
      }
    } else if (isStoragePathInside(current.generatedDir, current.mediaRoot)) {
      throw new StorageMigrationError(400, "当前生成目录包含资产库根目录，无法安全迁移，请先调整生成目录");
    }
    if (
      isStoragePathInside(current.workflowDir, current.generatedDir) ||
      isStoragePathInside(current.generatedDir, current.workflowDir)
    ) {
      throw new StorageMigrationError(400, "当前工作流目录与生成目录存在包含关系，无法安全自动迁移，请先调整目录");
    }
    for (const [label, root] of [
      ["媒体根目录", current.mediaRoot],
      ["生成内容目录", current.generatedDir],
      ["工作流目录", current.workflowDir]
    ] as const) {
      if (isStoragePathInside(root, assetRoot)) {
        throw new StorageMigrationError(400, `新的资产库位置不能位于当前${label}或其子目录内`);
      }
    }
  }

  if (workflowChanged) {
    if (isStoragePathInside(current.workflowDir, workflowDir)) {
      throw new StorageMigrationError(400, "新的工作流位置不能位于当前工作流目录内");
    }
  }

  // Never mix workflow snapshots into uploads, thumbnails, or generated content.
  for (const managedAssetDir of [
    join(current.mediaRoot, "uploads"),
    join(current.mediaRoot, "thumbnails"),
    current.generatedDir
  ]) {
    if (workflowChanged && isStoragePathInside(managedAssetDir, workflowDir)) {
      throw new StorageMigrationError(400, "新的工作流位置不能位于上传、缩略图或生成内容目录内");
    }
  }

  const nextMediaRoot = assetChanged ? assetRoot : current.mediaRoot;
  const nextGeneratedDir = assetChanged ? resolve(assetRoot, "generated") : current.generatedDir;
  const next: StorageSettings = {
    mediaRoot: nextMediaRoot,
    workflowDir: workflowChanged ? workflowDir : current.workflowDir,
    generatedDir: nextGeneratedDir,
    uploadDir: resolve(nextMediaRoot, "uploads"),
    thumbnailDir: resolve(nextMediaRoot, "thumbnails")
  };

  const operations: StorageMigrationOperation[] = [];
  if (assetChanged) {
    operations.push(
      {
        kind: "uploads",
        label: "上传文件",
        source: resolve(current.mediaRoot, "uploads"),
        destination: resolve(assetRoot, "uploads")
      },
      {
        kind: "thumbnails",
        label: "缩略图",
        source: resolve(current.mediaRoot, "thumbnails"),
        destination: resolve(assetRoot, "thumbnails")
      },
      {
        kind: "generated",
        label: "生成内容",
        source: resolve(current.generatedDir),
        destination: resolve(assetRoot, "generated")
      }
    );
  }
  if (workflowChanged) {
    operations.push({
      kind: "workflow",
      label: "工作流快照",
      source: resolve(current.workflowDir),
      destination: resolve(workflowDir)
    });
  }

  return {
    assetChanged,
    workflowChanged,
    previous: current,
    next,
    operations
  };
}

export type AssetStorageRootRow = {
  id: string;
  storage_root: string | null;
  storage_path: string;
  thumbnail_path: string | null;
};

/**
 * Resolves the new storage_root for every asset before any file is copied.
 * Assets created before storage_root existed need special care: legacy
 * generated files live under STORAGE_DIR/generated and are only covered when
 * the current generatedDir is still the default subdirectory of mediaRoot.
 */
export function resolveAssetStorageUpdates(
  rows: AssetStorageRootRow[],
  plan: StorageMigrationPlan,
  legacyRoot: string
): Array<{ id: string; storageRoot: string }> {
  const updates: Array<{ id: string; storageRoot: string }> = [];
  const legacyGeneratedRoot = resolve(legacyRoot, "generated");
  for (const row of rows) {
    const legacy = row.storage_root === null;
    const oldRoot = row.storage_root ?? legacyRoot;
    let newRoot: string | null = null;
    if (plan.assetChanged && isSameStoragePath(oldRoot, plan.previous.mediaRoot)) {
      newRoot = plan.next.mediaRoot;
      if (legacy) {
        for (const relativePath of [row.storage_path, row.thumbnail_path].filter((value): value is string => Boolean(value))) {
          const normalized = relativePath.replaceAll("\\", "/");
          const isUploadOrThumbnail =
            normalized.startsWith("uploads/") || normalized.startsWith("thumbnails/");
          const isLegacyGenerated = normalized === "generated" || normalized.startsWith("generated/");
          const generatedCovered =
            !isLegacyGenerated || isSameStoragePath(plan.previous.generatedDir, legacyGeneratedRoot);
          if (!isUploadOrThumbnail && !(isLegacyGenerated && generatedCovered)) {
            throw new StorageMigrationError(
              409,
              `检测到旧版本遗留资产（${row.id}）位于迁移无法覆盖的位置（${relativePath}），已拒绝迁移以避免文件丢失；请先将旧文件迁入当前资产目录或恢复原来的生成目录设置。`
            );
          }
        }
      }
    } else if (plan.assetChanged && isSameStoragePath(oldRoot, plan.previous.generatedDir)) {
      newRoot = plan.next.generatedDir;
    } else if (!plan.assetChanged) {
      newRoot = oldRoot;
    } else {
      throw new StorageMigrationError(
        409,
        `检测到来自其他历史存储位置（${oldRoot}）的资产，无法自动迁移；请先将该目录文件迁回当前存储位置，或恢复原来的存储设置后重试。`
      );
    }
    if (!isSameStoragePath(oldRoot, newRoot)) updates.push({ id: row.id, storageRoot: newRoot });
  }
  return updates;
}

async function readTree(root: string): Promise<WalkedTree | null> {
  let rootStat;
  try {
    rootStat = await lstat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (rootStat.isSymbolicLink()) {
    throw new StorageMigrationError(400, `暂不支持迁移符号链接目录：${root}`);
  }
  if (!rootStat.isDirectory()) {
    throw new StorageMigrationError(400, `源路径不是文件夹：${root}`);
  }
  const files: WalkedTree["files"] = [];
  const directories: string[] = [];
  async function visit(directory: string, relativeDirectory: string) {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      const relativePath = relativeDirectory ? join(relativeDirectory, entry.name) : entry.name;
      if (entry.isSymbolicLink()) {
        throw new StorageMigrationError(400, `暂不支持迁移符号链接文件：${absolute}`);
      }
      if (entry.isDirectory()) {
        directories.push(relativePath);
        await visit(absolute, relativePath);
      } else if (entry.isFile()) {
        const info = await stat(absolute);
        files.push({
          relativePath,
          size: info.size,
          mode: info.mode,
          mtimeMs: info.mtimeMs,
          ino: info.ino,
          dev: info.dev
        });
      } else {
        throw new StorageMigrationError(400, `不支持迁移的文件类型：${absolute}`);
      }
    }
  }
  await visit(root, "");
  return { files, directories };
}

async function assertEmptyOrMissingDestination(destination: string) {
  let info;
  try {
    info = await lstat(destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new StorageMigrationError(400, `目标路径不是文件夹：${destination}`);
  }
  const entries = await readdir(destination);
  if (entries.length) {
    throw new StorageMigrationError(400, `目标文件夹必须为空：${destination}`);
  }
  return true;
}

async function pruneEmptyDirectories(root: string): Promise<void> {
  let info;
  try {
    info = await lstat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return;
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) await pruneEmptyDirectories(join(root, entry.name));
  }
  try {
    await rmdir(root);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "EPERM" && code !== "EBUSY") {
      throw error;
    }
  }
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest("hex");
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function copyFileVerified(source: string, destination: string, expectedSize: number, mode: number, mtimeMs: number) {
  await mkdir(dirname(destination), { recursive: true });
  const sourceHash = createHash("sha256");
  let written = 0;
  const sourceHandle = await open(source, "r");
  let destinationHandle: Awaited<ReturnType<typeof open>> | null = null;
  let destinationCreated = false;
  try {
    destinationHandle = await open(destination, "wx");
    destinationCreated = true;
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      sourceHash.update(buffer.subarray(0, bytesRead));
      let offset = 0;
      while (offset < bytesRead) {
        const { bytesWritten } = await destinationHandle.write(buffer, offset, bytesRead - offset, null);
        if (!bytesWritten) throw new Error("写入目标文件失败");
        offset += bytesWritten;
      }
      written += bytesRead;
    }
    await destinationHandle.sync();
    await destinationHandle.close();
    destinationHandle = null;
    if (written !== expectedSize) {
      throw new StorageMigrationError(500, `文件复制不完整：${source}`);
    }
    const destinationHash = await hashFile(destination);
    if (destinationHash !== sourceHash.digest("hex")) {
      throw new StorageMigrationError(500, `文件完整性校验失败：${destination}`);
    }
    await chmod(destination, mode).catch(() => undefined);
    await utimes(destination, new Date(), new Date(mtimeMs)).catch(() => undefined);
  } catch (error) {
    if (destinationHandle) await destinationHandle.close().catch(() => undefined);
    destinationHandle = null;
    if (destinationCreated) await unlink(destination).catch(() => undefined);
    throw error;
  } finally {
    await sourceHandle.close().catch(() => undefined);
    if (destinationHandle) await destinationHandle.close().catch(() => undefined);
  }
}

/**
 * Copies every planned directory tree into the target and verifies every file
 * by SHA-256. The source is never modified here. On failure all destination
 * files created by this call are removed again.
 */
export async function copyStorageMigrationPlan(
  plan: StorageMigrationPlan,
  hooks?: StorageMigrationCopyHooks
): Promise<StorageMigrationCopyResult> {
  const targetRoots: StorageMigrationCopyResult["targetRoots"] = [];
  const targetRootPaths = [
    ...(plan.assetChanged ? [plan.next.mediaRoot] : []),
    ...(plan.workflowChanged ? [plan.next.workflowDir] : [])
  ];
  for (const root of targetRootPaths) {
    if (targetRoots.some((item) => isSameStoragePath(item.root, root))) continue;
    targetRoots.push({ root, existed: await assertEmptyOrMissingDestination(root) });
  }

  const prepared: Array<{
    operation: StorageMigrationOperation;
    destinationExisted: boolean;
    tree: WalkedTree | null;
  }> = [];
  for (const operation of plan.operations) {
    const destinationExisted = await assertEmptyOrMissingDestination(operation.destination);
    const tree = await readTree(operation.source);
    prepared.push({ operation, destinationExisted, tree });
  }

  const files: StorageCopiedFile[] = [];
  const operationStates: StorageMigrationCopyResult["operationStates"] = [];
  let bytesCopied = 0;
  try {
    for (const item of prepared) {
      operationStates.push({
        kind: item.operation.kind,
        source: item.operation.source,
        destination: item.operation.destination,
        destinationExisted: item.destinationExisted
      });
      await mkdir(item.operation.destination, { recursive: true });
      for (const relativeDirectory of item.tree?.directories || []) {
        await mkdir(join(item.operation.destination, relativeDirectory), { recursive: true });
      }
    }

    const totalFiles = prepared.reduce((sum, item) => sum + (item.tree?.files.length || 0), 0);
    for (const item of prepared) {
      for (const file of item.tree?.files || []) {
        const copied: StorageCopiedFile = {
          kind: item.operation.kind,
          source: join(item.operation.source, file.relativePath),
          destination: join(item.operation.destination, file.relativePath),
          relativePath: file.relativePath,
          size: file.size,
          sourceMtimeMs: file.mtimeMs,
          sourceIno: file.ino,
          sourceDev: file.dev,
          destinationIno: 0,
          destinationDev: 0,
          destinationSize: 0
        };
        await hooks?.onBeforeCopyFile?.(copied, files.length, totalFiles);
        await copyFileVerified(copied.source, copied.destination, file.size, file.mode, file.mtimeMs);
        const destinationInfo = await lstat(copied.destination);
        copied.destinationIno = destinationInfo.ino;
        copied.destinationDev = destinationInfo.dev;
        copied.destinationSize = destinationInfo.size;
        files.push(copied);
        bytesCopied += file.size;
      }
    }
    return { files, operationStates, targetRoots, bytesCopied };
  } catch (error) {
    const rollback = await rollbackStorageMigrationCopies({ files, operationStates, targetRoots, bytesCopied });
    if (rollback.warnings.length && error instanceof Error) {
      error.message = `${error.message}（回滚提示：${rollback.warnings.join("；")}）`;
    }
    throw error;
  }
}

/**
 * Removes only files created by a previous copy. Used when copying or the DB
 * commit fails; source files remain untouched.
 */
export async function rollbackStorageMigrationCopies(result: StorageMigrationCopyResult) {
  const warnings: string[] = [];
  for (const file of [...result.files].reverse()) {
    try {
      const info = await lstat(file.destination);
      if (
        !info.isFile() ||
        info.size !== file.destinationSize ||
        info.ino !== file.destinationIno ||
        info.dev !== file.destinationDev
      ) {
        warnings.push(`目标文件已被其他操作修改，回滚时已保留：${file.destination}`);
        continue;
      }
      await unlink(file.destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        warnings.push(`回滚时无法删除新位置文件：${file.destination}`);
      }
    }
  }
  for (const state of [...result.operationStates].reverse()) {
    try {
      await pruneEmptyDirectories(state.destination);
      if (state.destinationExisted) {
        await mkdir(state.destination, { recursive: true });
      } else {
        const remaining = await lstat(state.destination).catch(() => null);
        if (remaining) warnings.push(`目标目录中存在额外文件，回滚时已保留：${state.destination}`);
      }
    } catch (error) {
      warnings.push(`回滚时无法清理目标目录：${state.destination}`);
    }
  }
  for (const target of [...result.targetRoots].reverse()) {
    try {
      if (target.existed) {
        await mkdir(target.root, { recursive: true });
      } else {
        await pruneEmptyDirectories(target.root);
        const remaining = await lstat(target.root).catch(() => null);
        if (remaining) warnings.push(`目标文件夹中存在额外文件，回滚时已保留：${target.root}`);
      }
    } catch (error) {
      warnings.push(`回滚时无法清理目标文件夹：${target.root}`);
    }
  }
  return { warnings };
}

/**
 * Deletes source files after the new settings have been committed. Failing to
 * delete an old copy is reported as a warning; the migrated data is already
 * valid in the new location.
 */
export async function cleanupStorageMigrationSources(plan: StorageMigrationPlan, result: StorageMigrationCopyResult) {
  let removedFiles = 0;
  const warnings: string[] = [];
  for (const file of result.files) {
    try {
      const info = await lstat(file.source);
      if (
        !info.isFile() ||
        info.size !== file.size ||
        info.ino !== file.sourceIno ||
        info.dev !== file.sourceDev ||
        Math.abs(info.mtimeMs - file.sourceMtimeMs) > 2
      ) {
        warnings.push(`源文件在迁移期间发生变化，已保留旧文件：${file.source}`);
        continue;
      }
      await unlink(file.source);
      removedFiles += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        warnings.push(`旧文件未能清理：${file.source}`);
      }
    }
  }
  for (const operation of plan.operations) {
    try {
      const info = await lstat(operation.source).catch(() => null);
      if (info?.isDirectory()) {
        await pruneEmptyDirectories(operation.source);
        const remaining = await lstat(operation.source).catch(() => null);
        if (remaining) warnings.push(`旧目录仍包含未迁移或已变化的文件，已保留：${operation.source}`);
      }
    } catch (error) {
      warnings.push(`旧目录未能清理：${operation.source}`);
    }
  }
  return { removedFiles, warnings };
}
