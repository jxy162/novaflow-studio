import { query } from "@/lib/db";
import { NODE_DEFAULT_CONFIG } from "@/lib/node-defaults";
import { getProviderModels } from "@/lib/provider-presets";
import {
  WORKFLOW_TEMPLATES,
  NODE_DEFINITIONS,
  allowedExtraInputDataTypes
} from "@/lib/workflow";
import { NODE_TYPES, type ProviderModel } from "@/lib/types";

export function getAgentNodeCatalog() {
  return NODE_TYPES.map((type) => {
    const definition = NODE_DEFINITIONS[type];
    return {
      type,
      label: definition.label,
      description: definition.description,
      inputs: definition.inputs,
      outputs: definition.outputs,
      defaultConfig: NODE_DEFAULT_CONFIG[type],
      extraInputDataTypes: allowedExtraInputDataTypes(type),
      extraOutputDataTypes: [...new Set(definition.outputs.map((port) => port.dataType))]
    };
  });
}

export function getAgentWorkflowTemplates() {
  return WORKFLOW_TEMPLATES;
}

export async function listAgentMediaProviders() {
  const result = await query<{
    id: string;
    name: string;
    kind: string;
    config: Record<string, unknown>;
    secret_ciphertext: string;
    is_default: boolean;
    notes: string;
    category: string;
  }>(
    `SELECT id, name, kind, config, secret_ciphertext, is_default, notes, category
       FROM providers ORDER BY COALESCE(sort_index, 999999), created_at ASC`
  );
  return result.rows.map((row) => {
    const models: ProviderModel[] = getProviderModels(row.config || {});
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      protocol: String((row.config || {}).protocol || row.kind || ""),
      isDefault: Boolean(row.is_default),
      hasSecret: Boolean(row.secret_ciphertext),
      notes: row.notes || "",
      category: row.category || "custom",
      models: models.map((model) => ({
        id: model.id,
        name: model.name,
        mode: model.mode,
        description: model.description,
        recommended: model.recommended,
        defaultDuration: model.defaultDuration,
        aspectRatio: model.aspectRatio,
        resolution: model.resolution,
        width: model.width,
        height: model.height
      }))
    };
  });
}
