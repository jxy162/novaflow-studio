import { NextResponse } from "next/server";
import { unlink } from "node:fs/promises";
import { z } from "zod";
import { query } from "@/lib/db";
import { assertWorkflowAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { withStorageMutationAccess } from "@/lib/storage-lock";
import { GraphSchema } from "@/lib/workflow";
import { writeWorkflowSnapshot } from "@/lib/workflow-files";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    await assertWorkflowAccess(id, user);
    const result = await query("SELECT * FROM workflows WHERE id = $1", [id]);
    return NextResponse.json({ workflow: result.rows[0] });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    return await withStorageMutationAccess(async () => {
    const user = await apiUser();
    const { id } = await context.params;
    const access = await assertWorkflowAccess(id, user, { write: true });
    const body = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(500).optional(),
        graph: GraphSchema.optional(),
        version: z.number().int().positive().optional()
      })
      .parse(await request.json());
    if (body.version && body.version !== access.version) {
      return NextResponse.json(
        { error: "工作流已被其他窗口修改，请刷新后再保存", currentVersion: access.version },
        { status: 409 }
      );
    }
    const result = await query(
      `UPDATE workflows
          SET name = COALESCE($2, name),
              description = COALESCE($3, description),
              graph = COALESCE($4, graph),
              version = version + 1,
              updated_at = now(),
              updated_by = $5
        WHERE id = $1
        RETURNING *`,
      [id, body.name ?? null, body.description ?? null, body.graph ? JSON.stringify(body.graph) : null, user.id]
    );
    const workflow = result.rows[0];
    const filePath = await writeWorkflowSnapshot({
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      graph: workflow.graph,
      version: workflow.version,
      teamId: workflow.team_id,
      createdBy: workflow.created_by,
      updatedBy: user.id,
      updatedAt: workflow.updated_at
    }).catch((error) => {
      console.warn("[workflow-snapshot]", error);
      return null;
    });
    if (filePath) await query("UPDATE workflows SET file_path = $2 WHERE id = $1", [id, filePath]).catch(() => undefined);
    return NextResponse.json({ workflow });
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    return await withStorageMutationAccess(async () => {
    const user = await apiUser();
    const { id } = await context.params;
    const access = await assertWorkflowAccess(id, user, { write: true });
    if (user.role !== "admin" && access.created_by !== user.id) {
      return NextResponse.json({ error: "Only the workflow owner can delete it" }, { status: 403 });
    }
    const file = await query<{ file_path: string | null }>("SELECT file_path FROM workflows WHERE id = $1", [id]);
    await query("DELETE FROM workflows WHERE id = $1", [id]);
    if (file.rows[0]?.file_path) await unlink(file.rows[0].file_path).catch(() => undefined);
    return NextResponse.json({ ok: true });
    });
  } catch (error) {
    return jsonError(error);
  }
}
