import { NextResponse } from "next/server";
import { z } from "zod";
import { assertAssetAccess } from "@/lib/api-auth";
import { createAgentWorkflow } from "@/lib/agent/workflow-service";
import type { SessionUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, HttpError, jsonError } from "@/lib/http";
import { withStorageMutationAccess } from "@/lib/storage-lock";
import {
  MAX_WORKFLOW_IMPORT_REQUEST_BYTES,
  parseWorkflowShareFile,
  parseWorkflowShareJson
} from "@/lib/workflow-sharing";

export const runtime = "nodejs";

const teamIdSchema = z.string().uuid();

type ImportOptions = {
  name?: unknown;
  description?: unknown;
  teamId?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function splitImportBody(
  body: unknown
): { payload: unknown; options: ImportOptions } | { errors: string[] } {
  if (!isRecord(body)) {
    return { errors: ["请求体必须为 JSON 对象。"] };
  }
  if (Object.prototype.hasOwnProperty.call(body, "payload")) {
    if (body.payload === undefined) {
      return { errors: ["payload：缺少待导入的工作流内容。"] };
    }
    return {
      payload: body.payload,
      options: {
        name: body.name,
        description: body.description,
        teamId: body.teamId
      }
    };
  }
  // Convenience path: the request body itself is the export document.
  return { payload: body, options: {} };
}

function validateImportOptions(
  options: ImportOptions,
  fallback: { name: string; description: string }
): { name: string; description: string; teamId: string | null; errors: string[] } {
  const errors: string[] = [];
  let name = fallback.name;
  let description = fallback.description;
  let teamId: string | null = null;

  if (options.name !== undefined) {
    if (typeof options.name !== "string") {
      errors.push("name：导入名称必须为字符串。");
    } else {
      const trimmed = options.name.trim();
      if (!trimmed) {
        errors.push("name：导入名称不能为空。");
      } else if (trimmed.length > 100) {
        errors.push(`name：导入名称不能超过 100 个字符（当前 ${trimmed.length} 个字符）。`);
      } else {
        name = trimmed;
      }
    }
  }

  if (options.description !== undefined) {
    if (typeof options.description !== "string") {
      errors.push("description：导入描述必须为字符串。");
    } else {
      const trimmed = options.description.trim();
      if (trimmed.length > 500) {
        errors.push(`description：导入描述不能超过 500 个字符（当前 ${trimmed.length} 个字符）。`);
      } else {
        description = trimmed;
      }
    }
  }

  if (options.teamId !== undefined && options.teamId !== null) {
    if (typeof options.teamId !== "string" || !teamIdSchema.safeParse(options.teamId.trim()).success) {
      errors.push("teamId：必须为有效的团队 ID 或 null。");
    } else {
      teamId = options.teamId.trim();
    }
  }

  return { name, description, teamId, errors };
}

async function readJsonBody(request: Request): Promise<unknown> {
  const limitMb = Math.round(MAX_WORKFLOW_IMPORT_REQUEST_BYTES / 1024 / 1024);
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_WORKFLOW_IMPORT_REQUEST_BYTES) {
    throw new HttpError(413, "导入请求体过大", [
      `请求体超过 ${limitMb} MB 上限，请压缩工作流内容后再导入。`
    ]);
  }

  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_WORKFLOW_IMPORT_REQUEST_BYTES) {
    throw new HttpError(413, "导入请求体过大", [
      `请求体超过 ${limitMb} MB 上限，请压缩工作流内容后再导入。`
    ]);
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "导入请求不是有效的 JSON", [
      "请求体必须为有效的 JSON 对象。"
    ]);
  }
}

async function findUnavailableAssetIds(user: SessionUser, assetIds: string[]) {
  if (!assetIds.length) return [];
  const results = await Promise.all(
    assetIds.map(async (assetId) => {
      try {
        await assertAssetAccess(assetId, user);
        return null;
      } catch (error) {
        // Keep "missing" and "not accessible" indistinguishable and never
        // surface asset names or existence details from other users.
        if (error instanceof HttpError && error.status === 404) return assetId;
        throw error;
      }
    })
  );
  return results.filter((value): value is string => Boolean(value));
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    return await withStorageMutationAccess(async () => {
      const user = await apiUser();
      const body = await readJsonBody(request);
      const split = splitImportBody(body);
      if ("errors" in split) {
        return NextResponse.json(
          { error: "导入请求无效", details: split.errors },
          { status: 400 }
        );
      }

      const parsed =
        typeof split.payload === "string"
          ? parseWorkflowShareJson(split.payload)
          : parseWorkflowShareFile(split.payload);
      if (!parsed.ok) {
        return NextResponse.json(
          { error: "导入文件校验失败", details: parsed.errors },
          { status: 400 }
        );
      }

      const options = validateImportOptions(split.options, {
        name: parsed.normalized.name,
        description: parsed.normalized.description
      });
      if (options.errors.length) {
        return NextResponse.json(
          { error: "导入选项校验失败", details: options.errors },
          { status: 400 }
        );
      }

      if (options.teamId) {
        const membership = await query(
          "SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2",
          [options.teamId, user.id]
        );
        if (!membership.rowCount && user.role !== "admin") {
          throw new HttpError(403, "你不是所选团队的成员", ["teamId：无权使用所选团队。"]);
        }
      }

      const unavailableAssetIds = await findUnavailableAssetIds(
        user,
        parsed.preview.assetReferences
      );
      const warnings = [...parsed.preview.warnings];
      for (const assetId of unavailableAssetIds) {
        warnings.push(
          `素材不可用：${assetId}（不存在或当前账号无权访问），导入后请在对应节点重新选择。`
        );
      }

      const workflow = await createAgentWorkflow(user, {
        name: options.name,
        description: options.description,
        graph: parsed.normalized.graph,
        teamId: options.teamId
      });

      return NextResponse.json(
        {
          workflow: {
            id: workflow.id,
            name: workflow.name,
            description: workflow.description,
            version: workflow.version,
            updatedAt: workflow.updatedAt,
            graph: workflow.graph
          },
          warnings,
          preview: parsed.preview
        },
        { status: 201 }
      );
    });
  } catch (error) {
    return jsonError(error);
  }
}
