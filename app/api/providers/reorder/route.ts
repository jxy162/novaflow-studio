import { NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db";
import { requireAdminUser } from "@/lib/api-auth";
import { assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const body = z.object({ ids: z.array(z.string().uuid()).max(200) }).parse(await request.json());
    await withTransaction(async (client) => {
      for (let index = 0; index < body.ids.length; index += 1) {
        await client.query("UPDATE providers SET sort_index = $2 WHERE id = $1", [body.ids[index], index]);
      }
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
