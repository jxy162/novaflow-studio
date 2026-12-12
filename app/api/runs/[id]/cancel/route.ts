import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { assertRunAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await assertRunAccess(id, user);
    const result = await query<{ status: string; cancel_requested: boolean }>(
      `UPDATE runs
          SET cancel_requested = true,
              status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
              finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
        WHERE id = $1 AND status IN ('queued','running')
        RETURNING status, cancel_requested`,
      [id]
    );
    if (!result.rowCount) {
      const exists = await query("SELECT status FROM runs WHERE id = $1", [id]);
      if (!exists.rowCount) return NextResponse.json({ error: "运行记录不存在" }, { status: 404 });
      return NextResponse.json({ error: "任务已经结束，无法取消" }, { status: 409 });
    }
    await query("INSERT INTO run_events (run_id, level, message) VALUES ($1, 'warning', '已请求取消任务')", [id]);
    return NextResponse.json({ run: result.rows[0] });
  } catch (error) {
    return jsonError(error);
  }
}