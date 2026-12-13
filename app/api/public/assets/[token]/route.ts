import { Readable } from "node:stream";
import { verifyAssetToken } from "@/lib/crypto";
import { query } from "@/lib/db";
import { fileStats, nodeReadStream } from "@/lib/media";

export const runtime = "nodejs";

type Context = { params: Promise<{ token: string }> };

function contentType(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  return (
    {
      mp4: "video/mp4",
      webm: "video/webm",
      mov: "video/quicktime",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      gif: "image/gif",
      mp3: "audio/mpeg",
      wav: "audio/wav",
      m4a: "audio/mp4",
      aac: "audio/aac"
    }[extension || ""] || "application/octet-stream"
  );
}

export async function GET(_request: Request, context: Context) {
  const { token } = await context.params;
  const payload = verifyAssetToken(token);
  if (!payload) return new Response("Link expired or invalid", { status: 403 });
  try {
    const result = await query<{ storage_path: string; storage_root: string | null }>(
      "SELECT storage_path, storage_root FROM assets WHERE id = $1",
      [payload.a]
    );
    const asset = result.rows[0];
    if (!asset || asset.storage_path !== payload.p) return new Response("Not found", { status: 404 });
    const root = asset.storage_root || undefined;
    const info = await fileStats(payload.p, root);
    const stream = Readable.toWeb(nodeReadStream(payload.p, undefined, undefined, root)) as ReadableStream;
    return new Response(stream, {
      headers: {
        "Content-Type": contentType(payload.p),
        "Content-Length": String(info.size),
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": "inline"
      }
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}