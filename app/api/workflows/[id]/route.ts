import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { GraphSchema } from "@/lib/workflow";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    await apiUser();
    const { id } = await context.params;
    const result = await query("SELECT * FROM workflows WHERE id = $1", [id]);
    if (!result.rowCount) return NextResponse.json({ error: "工作流不存在" }, { status: 404 });
    return NextResponse.json({ workflow: result.rows[0] });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await apiUser();
    const { id } = await context.params;
    const body = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(500).optional(),
        graph: GraphSchema.optional(),
        version: z.number().int().positive().optional()
      })
      .parse(await request.json());
    const existing = await query<{ version: number }>("SELECT version FROM workflows WHERE id = $1", [id]);
    if (!existing.rowCount) return NextResponse.json({ error: "工作流不存在" }, { status: 404 });
    if (body.version && body.version !== existing.rows[0].version) {
      return NextResponse.json(
        { error: "工作流已被其他窗口修改，请刷新后再保存", currentVersion: existing.rows[0].version },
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
    await apiUser();
    const { id } = await context.params;
    const result = await query("DELETE FROM workflows WHERE id = $1 RETURNING id", [id]);
    if (!result.rowCount) return NextResponse.json({ error: "工作流不存在" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}