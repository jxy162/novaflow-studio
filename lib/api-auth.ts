import { query } from "./db";
import { HttpError } from "./http";

export async function requireApiUser() {
  const { getCurrentUser } = await import("./auth");
  const user = await getCurrentUser();
  if (!user) throw new HttpError(401, "Authentication required");
  return user;
}

export async function assertOwnedWorkflow(id: string) {
  const result = await query<{ id: string; name: string; graph: unknown; version: number }>(
    "SELECT id, name, graph, version FROM workflows WHERE id = $1",
    [id]
  );
  if (!result.rowCount) throw new HttpError(404, "Workflow not found");
  return result.rows[0];
}
