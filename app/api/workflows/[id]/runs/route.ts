import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    const body = z
      .object({ input: z.record(z.string(), z.unknown()).default({}) })
      .parse(await request.json().catch(() => ({})));
    const workflow = await query<{ id: string; name: string }>(
      "SELECT id, name FROM workflows WHERE id = $1",
      [id]
    );
    if (!workflow.rowCount) return NextResponse.json({ error: "工作流不存在" }, { status: 404 });
    const queued = await query<{ count: number }>(
      "SELECT count(*)::int AS count FROM runs WHERE workflow_id = $1 AND status IN ('queued','running')",
      [id]
    );
    if ((queued.rows[0]?.count || 0) >= 10) {
      return NextResponse.json({ error: "该工作流排队任务过多，请等待现有任务完成" }, { status: 429 });
    }
    const run = await query(
      `INSERT INTO runs (workflow_id, workflow_name, input, created_by)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [id, workflow.rows[0].name, JSON.stringify(body.input), user.id]
    );
    await query("INSERT INTO run_events (run_id, level, message) VALUES ($1, 'info', '任务已进入队列')", [
      run.rows[0].id
    ]);
    return NextResponse.json({ run: run.rows[0] }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}