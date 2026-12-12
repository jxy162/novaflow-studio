import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { assertWorkflowAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { GraphSchema } from "@/lib/workflow";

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
    const user = await apiUser();
    const { id } = await context.params;
    const access = await assertWorkflowAccess(id, user);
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
              updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [id, body.name ?? null, body.description ?? null, body.graph ? JSON.stringify(body.graph) : null]
    );
    return NextResponse.json({ workflow: result.rows[0] });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await assertWorkflowAccess(id, user);
    await query("DELETE FROM workflows WHERE id = $1", [id]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}