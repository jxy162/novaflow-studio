import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { createWorkflowGraph, type WorkflowTemplate } from "@/lib/workflow";

export const runtime = "nodejs";

export async function GET() {
  try {
    const user = await apiUser();
    const result = await query(
      `SELECT w.*,
              (SELECT count(*) FROM runs r WHERE r.workflow_id = w.id)::int AS run_count,
              (SELECT max(r.created_at) FROM runs r WHERE r.workflow_id = w.id) AS last_run_at
         FROM workflows w
        WHERE w.created_by = $1
        ORDER BY w.updated_at DESC`,
      [user.id]
    );
    return NextResponse.json({ workflows: result.rows });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const body = z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(500).default(""),
        template: z.enum(["blank", "text-to-video", "image-to-video", "multi-shot"]).default("blank")
      })
      .parse(await request.json());
    const graph = createWorkflowGraph(body.template as WorkflowTemplate);
    const result = await query(
      `INSERT INTO workflows (name, description, graph, created_by)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [body.name, body.description, JSON.stringify(graph), user.id]
    );
    return NextResponse.json({ workflow: result.rows[0] }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
