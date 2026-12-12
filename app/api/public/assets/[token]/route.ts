import { Readable } from "node:stream";
import { verifyAssetToken } from "@/lib/crypto";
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
      gif: "image/gif"
    }[extension || ""] || "application/octet-stream"
  );
}

export async function GET(_request: Request, context: Context) {
  const { token } = await context.params;
  const payload = verifyAssetToken(token);
  if (!payload) return new Response("Link expired or invalid", { status: 403 });
  try {
    const info = await fileStats(payload.p);
    const stream = Readable.toWeb(nodeReadStream(payload.p)) as ReadableStream;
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
