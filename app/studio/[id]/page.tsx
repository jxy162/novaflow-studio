import { notFound } from "next/navigation";
import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { getWorkflowAccess } from "@/lib/api-auth";
import { serializeAsset } from "@/lib/assets";
import { listCharacters, listWhiteModels } from "@/lib/character-service";
import { GraphSchema } from "@/lib/workflow";
import { StudioClient } from "./studio-client";
import type { AssetRecord, ProviderPublic } from "@/lib/types";

export const metadata = { title: "节点编辑器" };
export const dynamic = "force-dynamic";

export default async function StudioPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser();
  const { id } = await params;
  const queryParams = searchParams ? await searchParams : {};
  let workflow;
  try {
    workflow = await getWorkflowAccess(id, user);
  } catch {
    notFound();
  }
  const [providerResult, assetResult, characters, whiteModels] = await Promise.all([
    query(
      `SELECT id, name, kind, base_url, config, secret_ciphertext, is_default, notes, category, sort_index, created_at, updated_at
         FROM providers ORDER BY COALESCE(sort_index, 999999), created_at ASC`
    ),
    query<AssetRecord>(
      "SELECT * FROM assets WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 200",
      [user.id]
    ),
    listCharacters(user),
    listWhiteModels(user)
  ]);
  const providers: ProviderPublic[] = providerResult.rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    config: row.config,
    hasSecret: Boolean(row.secret_ciphertext),
    isDefault: Boolean(row.is_default),
    notes: row.notes || "",
    category: row.category || "custom",
    sortIndex: Number(row.sort_index || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
  const graph = GraphSchema.parse(workflow.graph);
  const requestedNodeId = typeof queryParams.node === "string" ? queryParams.node : null;
  const initialSelectedNodeId =
    requestedNodeId && graph.nodes.some((node) => node.id === requestedNodeId) ? requestedNodeId : null;
  const initialAgentMode = queryParams.agent === "storyboard" ? "storyboard" : null;
  const initialAgentStoryboardId =
    typeof queryParams.storyboardId === "string" && queryParams.storyboardId.trim() ? queryParams.storyboardId.trim() : null;
  return (
    <StudioClient
      workflow={{
        id: workflow.id,
        name: workflow.name,
        description: workflow.description,
        graph,
        version: workflow.version,
        updatedAt: workflow.updated_at
      }}
      providers={providers}
      initialAssets={assetResult.rows.map(serializeAsset)}
      characters={characters}
      whiteModels={whiteModels}
      currentUser={{ id: user.id, username: user.username, name: user.name, role: user.role }}
      canEdit={workflow.canEdit}
      accessRole={workflow.accessRole}
      initialSelectedNodeId={initialSelectedNodeId}
      initialAgentMode={initialAgentMode}
      initialAgentStoryboardId={initialAgentStoryboardId}
    />
  );
}
