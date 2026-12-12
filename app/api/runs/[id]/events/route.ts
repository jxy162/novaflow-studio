import { query } from "@/lib/db";
import { assertRunAccess } from "@/lib/api-auth";
import { apiUser, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    await assertRunAccess(id, user);
    const encoder = new TextEncoder();
    let closed = false;
    const stream = new ReadableStream({
      start(controller) {
        let lastEventId = 0;
        let lastStatus = "";
        const send = (event: string, data: unknown) => {
          if (closed) return;
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        const finish = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // Stream may already be closed.
          }
        };
        const tick = async () => {
          if (closed) return;
          try {
            const run = await query("SELECT * FROM runs WHERE id = $1", [id]);
            if (!run.rowCount) {
              send("error", { error: "运行记录不存在" });
              finish();
              return;
            }
            const events = await query(
              "SELECT * FROM run_events WHERE run_id = $1 AND id > $2 ORDER BY id ASC LIMIT 100",
              [id, lastEventId]
            );
            for (const event of events.rows) {
              lastEventId = Math.max(lastEventId, Number(event.id));
              send("log", event);
            }
            send("run", run.rows[0]);
            const status = String(run.rows[0].status);
            if (["succeeded", "failed", "cancelled"].includes(status) && status === lastStatus) {
              setTimeout(finish, 600);
              return;
            }
            lastStatus = status;
            setTimeout(tick, 1500);
          } catch (error) {
            send("error", { error: error instanceof Error ? error.message : String(error) });
            finish();
          }
        };
        void tick();
        request.signal.addEventListener("abort", finish);
      }
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
      }
    });
  } catch (error) {
    return jsonError(error);
  }
}