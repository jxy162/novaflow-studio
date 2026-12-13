import { query } from "./db";
import { HttpError } from "./http";
import type { SessionUser } from "./auth";

export type WorkflowAccess = {
  id: string;
  name: string;
  description: string;
  graph: unknown;
  version: number;
  created_by: string | null;
  team_id: string | null;
  updated_by: string | null;
  updated_at: string;
  canEdit: boolean;
  accessRole: "owner" | "admin" | "team" | "collaborator" | "viewer";
};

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

export async function getWorkflowAccess(id: string, user: SessionUser): Promise<WorkflowAccess> {
  const result = await query<{
    id: string;
    name: string;
    description: string;
    graph: unknown;
    version: number;
    created_by: string | null;
    team_id: string | null;
    updated_by: string | null;
    updated_at: string;
    team_role: string | null;
    collab_role: string | null;
  }>(
    `SELECT w.id, w.name, w.description, w.graph, w.version, w.created_by, w.team_id,
            w.updated_by, w.updated_at,
            tm.role AS team_role, wc.role AS collab_role
       FROM workflows w
       LEFT JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = $2
       LEFT JOIN workflow_collaborators wc ON wc.workflow_id = w.id AND wc.user_id = $2
      WHERE w.id = $1
        AND (
          $3::boolean = true
          OR w.created_by = $2
          OR tm.user_id IS NOT NULL
          OR wc.user_id IS NOT NULL
        )`,
    [id, user.id, user.role === "admin"]
  );
  const workflow = result.rows[0];
  if (!workflow) throw new HttpError(404, "Workflow not found");
  const owner = workflow.created_by === user.id;
  const teamMember = Boolean(workflow.team_role);
  const collaborator = workflow.collab_role === "editor";
  const canEdit = user.role === "admin" || owner || teamMember || collaborator;
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    graph: workflow.graph,
    version: workflow.version,
    created_by: workflow.created_by,
    team_id: workflow.team_id,
    updated_by: workflow.updated_by,
    updated_at: workflow.updated_at,
    canEdit,
    accessRole: user.role === "admin" ? "admin" : owner ? "owner" : teamMember ? "team" : collaborator ? "collaborator" : "viewer"
  };
}

export async function assertWorkflowAccess(
  id: string,
  user: SessionUser,
  options: { write?: boolean } = {}
) {
  const workflow = await getWorkflowAccess(id, user);
  if (options.write && !workflow.canEdit) {
    throw new HttpError(403, "You do not have permission to edit this workflow");
  }
  return workflow;
}

async function assetIsReadable(asset: { owner_id: string | null; run_id?: string | null }, user: SessionUser) {
  if (!asset.owner_id || asset.owner_id === user.id || user.role === "admin") return true;
  if (asset.run_id) {
    const run = await query<{ workflow_id: string }>("SELECT workflow_id FROM runs WHERE id = $1", [asset.run_id]);
    if (run.rows[0]) {
      try {
        await getWorkflowAccess(run.rows[0].workflow_id, user);
        return true;
      } catch {
        return false;
      }
    }
  }
  return false;
}

export async function assertRunAccess(id: string, user: SessionUser) {
  const result = await query<{ id: string; created_by: string | null; status: string; workflow_id: string }>(
    "SELECT id, created_by, status, workflow_id FROM runs WHERE id = $1",
    [id]
  );
  const run = result.rows[0];
  if (!run) throw new HttpError(404, "Run not found");
  if (user.role !== "admin" && run.created_by !== user.id) {
    await getWorkflowAccess(run.workflow_id, user);
  }
  return run;
}

export async function assertAssetAccess(id: string, user: SessionUser) {
  const result = await query<{ id: string; owner_id: string | null; run_id: string | null; storage_path: string; storage_root: string | null; thumbnail_path: string | null }>(
    "SELECT id, owner_id, run_id, storage_path, storage_root, thumbnail_path FROM assets WHERE id = $1",
    [id]
  );
  const asset = result.rows[0];
  if (!asset || !(await assetIsReadable(asset, user))) {
    throw new HttpError(404, "Asset not found");
  }
  return asset;
}

export async function assertStorageAccess(storagePath: string, user: SessionUser) {
  const result = await query<{ id: string; owner_id: string | null; run_id: string | null; storage_root: string | null }>(
    "SELECT id, owner_id, run_id, storage_root FROM assets WHERE storage_path = $1 OR thumbnail_path = $1 LIMIT 1",
    [storagePath]
  );
  const asset = result.rows[0];
  if (!asset || !(await assetIsReadable(asset, user))) {
    throw new HttpError(404, "File not found");
  }
  return asset;
}

export async function canUseAssetInWorkflow(assetId: string, workflowId: string, user: SessionUser) {
  const result = await query<{ owner_id: string | null }>("SELECT owner_id FROM assets WHERE id = $1", [assetId]);
  const asset = result.rows[0];
  if (!asset) return false;
  if (!asset.owner_id || asset.owner_id === user.id || user.role === "admin") return true;
  try {
    await getWorkflowAccess(workflowId, { ...user, id: asset.owner_id });
    return true;
  } catch {
    return false;
  }
}