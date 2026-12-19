import { NextResponse } from "next/server";
import { assertWorkflowAccess } from "@/lib/api-auth";
import { query } from "@/lib/db";
import { apiUser, HttpError, jsonError } from "@/lib/http";
import { GraphSchema } from "@/lib/workflow";
import {
  collectReferencedAssetIds,
  createWorkflowExport,
  serializeWorkflowShareFile,
  workflowShareFileName,
  type WorkflowShareAssetInput
} from "@/lib/workflow-sharing";
import type { WorkflowGraph } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

type WorkflowRow = {
  name: string;
  description: string | null;
  graph: unknown;
  version: number;
};

type AssetRow = {
  id: string;
  name: string;
  kind: string;
  mime_type: string;
  width: number | null;
  height: number | null;
  duration_seconds: string | number | null;
  size_bytes: string | number | null;
};

export async function GET(_request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    await assertWorkflowAccess(id, user);

    const workflowResult = await query<WorkflowRow>(
      "SELECT name, description, graph, version FROM workflows WHERE id = $1",
      [id]
    );
    const workflow = workflowResult.rows[0];
    if (!workflow) throw new HttpError(404, "工作流不存在");

    const graph = GraphSchema.parse(workflow.graph) as WorkflowGraph;
    const referencedAssetIds = collectReferencedAssetIds(graph);
    let assets: WorkflowShareAssetInput[] = [];
    if (referencedAssetIds.length) {
      // Only metadata is selected here: never URLs, storage paths or file bytes.
      const assetResult = await query<AssetRow>(
        `SELECT id::text AS id, name, kind, mime_type, width, height, duration_seconds, size_bytes
           FROM assets
          WHERE id::text = ANY($1::text[])`,
        [referencedAssetIds]
      );
      assets = assetResult.rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        mimeType: row.mime_type,
        width: row.width,
        height: row.height,
        durationSeconds: row.duration_seconds,
        sizeBytes: row.size_bytes
      }));
    }

    const payload = createWorkflowExport({
      name: workflow.name,
      description: workflow.description ?? "",
      version: workflow.version,
      graph,
      assets,
      exportedAt: new Date().toISOString()
    });
    const fileName = workflowShareFileName(workflow.name);

    return new NextResponse(serializeWorkflowShareFile(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return jsonError(error);
  }
}
