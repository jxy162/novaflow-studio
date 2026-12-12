import { query } from "./db";
import { HttpError } from "./http";
import type { SessionUser } from "./auth";

export async function requireApiUser() {
  const { getCurrentUser } = await import("./auth");
  const user = await getCurrentUser();
  if (!user) throw new HttpError(401, "Authentication required");
  return user;
}

export async function requireAdminUser(): Promise<SessionUser> {
  const user = await requireApiUser();
  if (user.role !== "admin") throw new HttpError(403, "Administrator access required");
  return user;
}

export async function assertWorkflowAccess(id: string, user: SessionUser) {
  const result = await query<{
    id: string;
    name: string;
    graph: unknown;
    version: number;
    created_by: string | null;
  }>("SELECT id, name, graph, version, created_by FROM workflows WHERE id = $1", [id]);
  const workflow = result.rows[0];
  if (!workflow || (user.role !== "admin" && workflow.created_by !== user.id)) {
    throw new HttpError(404, "Workflow not found");
  }
  return workflow;
}

export async function assertRunAccess(id: string, user: SessionUser) {
  const result = await query<{ id: string; created_by: string | null; status: string }>(
    "SELECT id, created_by, status FROM runs WHERE id = $1",
    [id]
  );
  const run = result.rows[0];
  if (!run || (user.role !== "admin" && run.created_by !== user.id)) {
    throw new HttpError(404, "Run not found");
  }
  return run;
}

export async function assertAssetAccess(id: string, user: SessionUser) {
  const result = await query<{ id: string; owner_id: string | null; storage_path: string; thumbnail_path: string | null }>(
    "SELECT id, owner_id, storage_path, thumbnail_path FROM assets WHERE id = $1",
    [id]
  );
  const asset = result.rows[0];
  if (!asset || (user.role !== "admin" && asset.owner_id !== user.id)) {
    throw new HttpError(404, "Asset not found");
  }
  return asset;
}

export async function assertStorageAccess(storagePath: string, user: SessionUser) {
  const result = await query<{ id: string; owner_id: string | null }>(
    "SELECT id, owner_id FROM assets WHERE storage_path = $1 OR thumbnail_path = $1 LIMIT 1",
    [storagePath]
  );
  const asset = result.rows[0];
  if (!asset || (user.role !== "admin" && asset.owner_id !== user.id)) {
    throw new HttpError(404, "File not found");
  }
  return asset;
}
