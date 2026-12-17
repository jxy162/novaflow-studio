import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { AgentLlmProviderKind } from "./providers";

export type AgentLlmProfileRow = {
  id: string;
  name: string;
  provider: AgentLlmProviderKind;
  base_url: string;
  model: string;
  api_key_ciphertext: string;
  config: Record<string, unknown>;
  is_enabled: boolean;
  is_default: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type AgentLlmProfilePublic = {
  id: string;
  name: string;
  provider: AgentLlmProviderKind;
  baseUrl: string;
  model: string;
  config: Record<string, unknown>;
  isEnabled: boolean;
  isDefault: boolean;
  hasApiKey: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AgentLlmProfileRuntime = AgentLlmProfilePublic & {
  apiKey: string;
};

export type AgentLlmProfileInput = {
  name: string;
  provider: AgentLlmProviderKind;
  baseUrl?: string;
  model: string;
  apiKey?: string;
  clearApiKey?: boolean;
  config?: Record<string, unknown>;
  isEnabled?: boolean;
  isDefault?: boolean;
};

export function serializeAgentLlmProfile(row: AgentLlmProfileRow): AgentLlmProfilePublic {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    baseUrl: row.base_url,
    model: row.model,
    config: row.config || {},
    isEnabled: Boolean(row.is_enabled),
    isDefault: Boolean(row.is_default),
    hasApiKey: Boolean(row.api_key_ciphertext),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function decryptApiKey(ciphertext: string | null | undefined): string {
  if (!ciphertext) return "";
  try {
    const payload = decryptSecret<{ apiKey?: string }>(ciphertext);
    return typeof payload.apiKey === "string" ? payload.apiKey : "";
  } catch {
    return "";
  }
}

function validateProfileInput(input: AgentLlmProfileInput) {
  const name = input.name.trim();
  const baseUrl = (input.baseUrl || "").trim();
  const model = input.model.trim();
  if (!name) throw new HttpError(400, "配置名称不能为空");
  if (!model) throw new HttpError(400, "模型名称不能为空");
  if (input.provider === "openai-compatible" && !baseUrl) {
    throw new HttpError(400, "OpenAI 兼容服务需要填写 Base URL");
  }
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("");
    } catch {
      throw new HttpError(400, "Base URL 必须是 http(s) 地址");
    }
  }
  return { name, baseUrl, model };
}

export async function listAgentLlmProfilesPublic(): Promise<AgentLlmProfilePublic[]> {
  const result = await query<AgentLlmProfileRow>(
    `SELECT * FROM agent_llm_profiles ORDER BY is_default DESC, is_enabled DESC, updated_at DESC`
  );
  return result.rows.map(serializeAgentLlmProfile);
}

export async function getAgentLlmProfileRuntime(id?: string): Promise<AgentLlmProfileRuntime> {
  const result = id
    ? await query<AgentLlmProfileRow>("SELECT * FROM agent_llm_profiles WHERE id = $1", [id])
    : await query<AgentLlmProfileRow>(
        `SELECT * FROM agent_llm_profiles
          WHERE is_enabled = true
          ORDER BY is_default DESC, updated_at DESC
          LIMIT 1`
      );
  const row = result.rows[0];
  if (!row) throw new HttpError(400, "尚未配置可用的 AI 助手模型，请管理员先在「AI 助手」设置中添加");
  if (!row.is_enabled) throw new HttpError(400, "所选 AI 助手模型已停用");
  return {
    ...serializeAgentLlmProfile(row),
    apiKey: decryptApiKey(row.api_key_ciphertext)
  };
}

export async function createAgentLlmProfile(input: AgentLlmProfileInput, actorId?: string): Promise<AgentLlmProfilePublic> {
  const { name, baseUrl, model } = validateProfileInput(input);
  const ciphertext = input.apiKey?.trim() ? encryptSecret({ apiKey: input.apiKey.trim() }) : "";
  return withTransaction(async (client) => {
    if (input.isDefault) await client.query("UPDATE agent_llm_profiles SET is_default = false WHERE is_default = true");
    const result = await client.query<AgentLlmProfileRow>(
      `INSERT INTO agent_llm_profiles
        (name, provider, base_url, model, api_key_ciphertext, config, is_enabled, is_default, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)
       RETURNING *`,
      [
        name,
        input.provider,
        baseUrl,
        model,
        ciphertext,
        JSON.stringify(input.config || {}),
        input.isEnabled ?? true,
        input.isDefault ?? false,
        actorId || null
      ]
    );
    return serializeAgentLlmProfile(result.rows[0]);
  });
}

export async function updateAgentLlmProfile(
  id: string,
  input: Partial<AgentLlmProfileInput>
): Promise<AgentLlmProfilePublic> {
  const existingResult = await query<AgentLlmProfileRow>("SELECT * FROM agent_llm_profiles WHERE id = $1", [id]);
  const existing = existingResult.rows[0];
  if (!existing) throw new HttpError(404, "AI 助手模型配置不存在");
  const merged: AgentLlmProfileInput = {
    name: input.name ?? existing.name,
    provider: input.provider ?? existing.provider,
    baseUrl: input.baseUrl ?? existing.base_url,
    model: input.model ?? existing.model,
    config: input.config ?? existing.config ?? {},
    isEnabled: input.isEnabled ?? existing.is_enabled,
    isDefault: input.isDefault ?? existing.is_default
  };
  const { name, baseUrl, model } = validateProfileInput(merged);
  let ciphertext = existing.api_key_ciphertext;
  if (input.clearApiKey) ciphertext = "";
  else if (input.apiKey !== undefined && input.apiKey.trim()) ciphertext = encryptSecret({ apiKey: input.apiKey.trim() });
  return withTransaction(async (client) => {
    if (merged.isDefault) {
      await client.query("UPDATE agent_llm_profiles SET is_default = false WHERE is_default = true AND id <> $1", [id]);
    }
    const result = await client.query<AgentLlmProfileRow>(
      `UPDATE agent_llm_profiles
          SET name = $2, provider = $3, base_url = $4, model = $5, api_key_ciphertext = $6,
              config = $7::jsonb, is_enabled = $8, is_default = $9, updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [id, name, merged.provider, baseUrl, model, ciphertext, JSON.stringify(merged.config || {}), merged.isEnabled, merged.isDefault]
    );
    return serializeAgentLlmProfile(result.rows[0]);
  });
}

export async function deleteAgentLlmProfile(id: string): Promise<{ ok: true }> {
  return withTransaction(async (client) => {
    const existing = await client.query<{ is_default: boolean }>("SELECT is_default FROM agent_llm_profiles WHERE id = $1", [id]);
    if (!existing.rowCount) throw new HttpError(404, "AI 助手模型配置不存在");
    await client.query("DELETE FROM agent_llm_profiles WHERE id = $1", [id]);
    if (existing.rows[0].is_default) {
      await client.query(
        `UPDATE agent_llm_profiles
            SET is_default = true, updated_at = now()
          WHERE id = (
            SELECT id FROM agent_llm_profiles WHERE is_enabled = true ORDER BY updated_at DESC LIMIT 1
          )`
      );
    }
    return { ok: true as const };
  });
}
