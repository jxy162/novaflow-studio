import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const jobs = new Map();
let nextId = 1;
const port = Number(process.env.MOCK_PROVIDER_PORT || 4010);

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://127.0.0.1:${port}`);
  response.setHeader("Access-Control-Allow-Origin", "*");

  if (request.method === "GET" && url.pathname === "/v1/models") {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({
      data: [
        { id: "mock-video-v1", display_name: "Mock Video v1", type: "text-to-video" },
        { id: "mock-video-pro", display_name: "Mock Video Pro", type: "both" },
        { id: "mock-image-v1", display_name: "Mock Image to Video", type: "image-to-video" }
      ]
    }));
    return;
  }

  if (request.method === "POST" && url.pathname === "/v1/video") {
    let body = "";
    for await (const chunk of request) body += chunk;
    const parsed = body ? JSON.parse(body) : {};
    const id = `job-${nextId++}`;
    jobs.set(id, { polls: 0, prompt: parsed.prompt || "", threshold: String(parsed.prompt || "").includes("[slow]") ? 30 : 2 });
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ data: { task_id: id } }));
    return;
  }

  if (request.method === "GET" && url.pathname.startsWith("/v1/video/")) {
    const id = url.pathname.split("/").at(-1);
    const job = jobs.get(id);
    if (!job) {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
      return;
    }
    job.polls += 1;
    response.setHeader("Content-Type", "application/json");
    if (job.polls < job.threshold) {
      response.end(JSON.stringify({ data: { status: "processing" } }));
    } else {
      response.end(
        JSON.stringify({
          data: {
            status: "succeeded",
            output: { video_url: `http://${request.headers.host}/video.mp4` },
            usage: { prompt_tokens: 12, completion_tokens: 24, total_tokens: 36 }
          }
        })
      );
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/video.mp4") {
    const payload = readFileSync(fileURLToPath(new URL("./mock.mp4", import.meta.url)));
    response.setHeader("Content-Type", "video/mp4");
    response.setHeader("Content-Length", String(payload.length));
    response.end(payload);
    return;
  }

  response.statusCode = 404;
  response.end("not found");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Mock provider listening on http://127.0.0.1:${port}`);
});



