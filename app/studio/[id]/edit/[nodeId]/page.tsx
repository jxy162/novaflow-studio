import { notFound } from "next/navigation";
import { getWorkflowAccess } from "@/lib/api-auth";
import { serializeAsset } from "@/lib/assets";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { GraphSchema } from "@/lib/workflow";
import { VideoEditWorkbench } from "@/components/studio/video-edit-workbench";
import type { AssetRecord } from "@/lib/types";

export const metadata = { title: "剪辑工作台" };
export const dynamic = "force-dynamic";

export default async function EditWorkbenchPage({
  params
}: {
  params: Promise<{ id: string; nodeId: string }>;
}) {
  const user = await requirePageUser();
  const { id, nodeId } = await params;
  let workflow;
  try {
    workflow = await getWorkflowAccess(id, user);
  } catch {
    notFound();
  }
  const graph = GraphSchema.parse(workflow.graph);
  const node = graph.nodes.find((item) => item.id === nodeId);
  if (!node || (node.type !== "edit" && node.type !== "stitch")) {
    notFound();
  }
  const assetResult = await query<AssetRecord>(
    "SELECT * FROM assets WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 200",
    [user.id]
  );
  return (
    <VideoEditWorkbench
      workflow={{
        id: workflow.id,
        name: workflow.name,
        description: workflow.description,
        graph,
        version: workflow.version,
        updatedAt: workflow.updated_at
      }}
      nodeId={nodeId}
      assets={assetResult.rows.map(serializeAsset)}
      canEdit={workflow.canEdit}
    />
  );
}
