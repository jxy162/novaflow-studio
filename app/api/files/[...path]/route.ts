import { Readable } from "node:stream";
import { assertStorageAccess } from "@/lib/api-auth";
import { apiUser, jsonError } from "@/lib/http";
import { fileStats, nodeReadStream } from "@/lib/media";

export const runtime = "nodejs";

type Context = { params: Promise<{ path: string[] }> };

function contentType(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  const types: Record<string, string> = {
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
    json: "application/json"
  };
  return types[extension || ""] || "application/octet-stream";
}

export async function GET(request: Request, context: Context) {
  try {
    const user = await apiUser();
    const segments = (await context.params).path;
    const relativePath = segments.join("/");
    const asset = await assertStorageAccess(relativePath, user);
    const root = asset.storage_root || undefined;
    const info = await fileStats(relativePath, root);
    const total = info.size;
    const range = request.headers.get("range");
    const type = contentType(relativePath);
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) return new Response(null, { status: 416 });
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (start > end || start >= total) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
      }
      const stream = Readable.toWeb(nodeReadStream(relativePath, start, end, root)) as ReadableStream;
      return new Response(stream, {
        status: 206,
        headers: {
          "Content-Type": type,
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=3600"
        }
      });
    }
    const stream = Readable.toWeb(nodeReadStream(relativePath, undefined, undefined, root)) as ReadableStream;
    return new Response(stream, {
      headers: {
        "Content-Type": type,
        "Content-Length": String(total),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": `inline; filename="${encodeURIComponent(relativePath.split("/").pop() || "asset")}"`
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Invalid storage path") {
      return new Response(null, { status: 404 });
    }
    return jsonError(error);
  }
}
