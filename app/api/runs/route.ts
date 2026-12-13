import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await apiUser();
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
    const allowed = ["queued", "running", "succeeded", "failed", "cancelled"];
    const values: unknown[] = [user.id, user.role === "admin"];
    let where = `WHERE ($2::boolean = true OR created_by = $1 OR EXISTS (
      SELECT 1 FROM workflows w WHERE w.id = runs.workflow_id AND (
        EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
        OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1)
      )
    ))`;
    if (status && allowed.includes(status)) {
      values.push(status);
      where += ` AND status = $${values.length}`;
    }
    values.push(limit, offset);
    const runs = await query(
      `SELECT * FROM runs ${where}
        ORDER BY created_at DESC
        LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    const totalValues = values.slice(0, values.length - 2);
    const total = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM runs ${where}`,
      totalValues
    );
    return NextResponse.json({ runs: runs.rows, total: total.rows[0]?.count || 0 });
  } catch (error) {
    return jsonError(error);
  }
}

const FilterSchema = z.object({ status: z.string().optional() });
