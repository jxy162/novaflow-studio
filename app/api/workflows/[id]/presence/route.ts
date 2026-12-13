import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { assertWorkflowAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    await assertWorkflowAccess(id, user);
    const result = await query(
      `SELECT u.id, u.username, u.name, p.cursor_node_id, p.last_seen_at
         FROM workflow_presence p JOIN users u ON u.id = p.user_id
        WHERE p.workflow_id = $1 AND p.last_seen_at > now() - interval '2 minutes'
        ORDER BY p.last_seen_at DESC`,
      [id]
    );
    return NextResponse.json({ users: result.rows });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await assertWorkflowAccess(id, user);
    const body = z.object({ cursorNodeId: z.string().max(160).nullable().optional() }).parse(await request.json().catch(() => ({})));
    await query(
      `INSERT INTO workflow_presence (workflow_id, user_id, cursor_node_id, last_seen_at)
       VALUES ($1,$2,$3,now())
       ON CONFLICT (workflow_id,user_id) DO UPDATE SET cursor_node_id = EXCLUDED.cursor_node_id, last_seen_at = now()`,
      [id, user.id, body.cursorNodeId || null]
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await query("DELETE FROM workflow_presence WHERE workflow_id = $1 AND user_id = $2", [id, user.id]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}