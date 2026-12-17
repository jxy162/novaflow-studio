import { mkdir } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { query } from "./db";
import { env } from "./env";

export type StorageSettings = {
  mediaRoot: string;
  workflowDir: string;
  generatedDir: string;
  uploadDir: string;
  thumbnailDir: string;
};

export type StorageSettingsInput = {
  mediaRoot?: string;
  workflowDir?: string;
  generatedDir?: string;
};

const SETTINGS_KEY = "storage";
let cache: { value: StorageSettings; at: number } | null = null;

function normalizePath(value: unknown, base: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  return isAbsolute(raw) ? resolve(raw) : resolve(base, raw);
}

function buildSettings(value: Record<string, unknown> = {}): StorageSettings {
  const mediaRoot = normalizePath(value.mediaRoot, resolve(env().STORAGE_DIR)) || resolve(env().STORAGE_DIR);
  const workflowDir = normalizePath(value.workflowDir, mediaRoot) || resolve(mediaRoot, "workflows");
  const generatedDir = normalizePath(value.generatedDir, mediaRoot) || resolve(mediaRoot, "generated");
  return {
    mediaRoot,
    workflowDir,
    generatedDir,
    uploadDir: resolve(mediaRoot, "uploads"),
    thumbnailDir: resolve(mediaRoot, "thumbnails")
  };
}

export async function getStorageSettings(force = false): Promise<StorageSettings> {
  if (!force && cache && Date.now() - cache.at < 2_000) return cache.value;
  let stored: Record<string, unknown> = {};
  try {
    const result = await query<{ value: Record<string, unknown> }>(
      "SELECT value FROM app_settings WHERE key = $1",
      [SETTINGS_KEY]
    );
    stored = result.rows[0]?.value || {};
  } catch {
    // Migration may not have run yet; fall back to environment defaults.
  }
  const value = buildSettings(stored);
  cache = { value, at: Date.now() };
  return value;
}

export async function saveStorageSettings(input: StorageSettingsInput): Promise<StorageSettings> {
  const current = await getStorageSettings(true);
  const mediaRoot = normalizePath(input.mediaRoot, current.mediaRoot) || current.mediaRoot;
  const next = buildSettings({
    mediaRoot,
    workflowDir: normalizePath(input.workflowDir, mediaRoot) || resolve(mediaRoot, "workflows"),
    generatedDir: normalizePath(input.generatedDir, mediaRoot) || resolve(mediaRoot, "generated")
  });
  await Promise.all([
    mkdir(next.mediaRoot, { recursive: true }),
    mkdir(next.workflowDir, { recursive: true }),
    mkdir(next.generatedDir, { recursive: true }),
    mkdir(next.uploadDir, { recursive: true }),
    mkdir(next.thumbnailDir, { recursive: true })
  ]);
  await query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify({ mediaRoot: next.mediaRoot, workflowDir: next.workflowDir, generatedDir: next.generatedDir })]
  );
  cache = { value: next, at: Date.now() };
  return next;
}

export async function ensureConfiguredStorage(force = false) {
  const settings = await getStorageSettings(force);
  await Promise.all([
    mkdir(settings.mediaRoot, { recursive: true }),
    mkdir(settings.workflowDir, { recursive: true }),
    mkdir(settings.generatedDir, { recursive: true }),
    mkdir(settings.uploadDir, { recursive: true }),
    mkdir(settings.thumbnailDir, { recursive: true })
  ]);
  return settings;
}
