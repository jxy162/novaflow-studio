import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/api-auth";
import { assertMutationOrigin, HttpError, jsonError } from "@/lib/http";
import { discoverProviderModels } from "@/lib/providers/model-discovery";
import { PROVIDER_KINDS } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const body = z
      .object({
        providerId: z.string().uuid().optional(),
        kind: z.enum(PROVIDER_KINDS),
        baseUrl: z.string().url().nullish().or(z.literal("")),
        apiKey: z.string().max(1000).optional(),
        config: z.record(z.string(), z.unknown()).default({})
      })
      .parse(await request.json());
    const result = await discoverProviderModels({
      providerId: body.providerId,
      kind: body.kind,
      baseUrl: body.baseUrl || null,
      apiKey: body.apiKey,
      config: body.config
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error);
    const message = error instanceof Error ? error.message : String(error);
    return jsonError(new HttpError(502, `拉取模型列表失败：${message}`));
  }
}
