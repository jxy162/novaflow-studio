import { NextResponse } from "next/server";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { deleteWhiteModel, requireWhiteModel, updateWhiteModel } from "@/lib/character-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    return NextResponse.json({ whiteModel: await requireWhiteModel(user, id) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    const whiteModel = await updateWhiteModel(user, id, await request.json());
    return NextResponse.json({ whiteModel });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await deleteWhiteModel(user, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
