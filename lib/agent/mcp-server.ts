import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { CallToolResult, ContentBlock, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { env } from "@/lib/env";
import packageJson from "../../package.json";
import type { AgentToolContext, AgentToolDefinition, AgentToolResult } from "./tool-registry";

export const MCP_SERVER_NAME = "novaflow-studio";
export const MCP_SERVER_VERSION: string = packageJson.version || "1.6.8";
export const NODE_CATALOG_URI = "novaflow://node-catalog";
export const WORKFLOW_RESOURCE_TEMPLATE = "novaflow://workflows/{workflowId}";
export const RUN_RESOURCE_TEMPLATE = "novaflow://runs/{runId}";

export const MCP_SERVER_INSTRUCTIONS = [
  "NovaFlow Studio 本地桌面 MCP 服务：管理 AI 视频工作流、节点目录、媒体服务、素材与生成任务。",
  "修改工作流前先调用 get_workflow 读取当前版本，并读取 get_node_catalog 了解节点、端口和默认配置；",
  "局部修改优先用 patch_workflow 并带 baseVersion；保存并 validate_workflow 后再 start_run。",
  "运行是异步的：用 get_run 查看状态与输出，或用 wait_for_run 等待（可多次调用）。",
  "inspect_asset 会内联图片/视频帧（或音频），本地桌面模式也会返回 localPath。"
].join("\n");

export type McpContextProvider = () => Promise<AgentToolContext>;

export type McpResourceOptions = {
  catalog?: boolean;
  workflows?: boolean;
  runs?: boolean;
};

export type CreateNovaFlowMcpServerOptions = {
  name?: string;
  version?: string;
  instructions?: string;
  /** Defaults to AGENT_TOOLS from the tool registry. */
  tools?: AgentToolDefinition[];
  /** Defaults to the desktop admin actor (resolved per tool call). */
  context?: AgentToolContext | McpContextProvider;
  /** Defaults to all built-in resources. Pass false for tools-only servers. */
  resources?: boolean | McpResourceOptions;
};

/**
 * Resolves the actor for every tool/resource invocation. In desktop mode the
 * current user is the local administrator (cookie-less), which is the single
 * user of the loopback-only MCP endpoint.
 */
export async function resolveDesktopAdminContext(): Promise<AgentToolContext> {
  if (!env().NOVAFLOW_DESKTOP) throw new Error("本地 MCP 服务仅在桌面版可用");
  const { getCurrentUser } = await import("@/lib/auth");
  const actor = await getCurrentUser();
  if (!actor) throw new Error("未找到可用的桌面管理员账号");
  if (actor.role !== "admin") throw new Error("本地 MCP 服务需要管理员账号");
  return { actor, isDesktop: true, allowLocalFilePaths: true };
}

function toContextProvider(context?: AgentToolContext | McpContextProvider): McpContextProvider {
  if (!context) return resolveDesktopAdminContext;
  if (typeof context === "function") return context;
  return async () => context;
}

/**
 * Maps the tool registry effect metadata onto MCP tool annotations. Explicit
 * booleans matter: MCP defaults `destructiveHint` to true when omitted.
 */
export function buildToolAnnotations(tool: AgentToolDefinition): ToolAnnotations {
  const readOnly = tool.effect === "read";
  const destructive = tool.destructive === true;
  return {
    title: tool.title,
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: readOnly,
    openWorldHint: tool.name === "import_asset" || tool.name === "start_run"
  };
}

/**
 * Converts an agent tool result into MCP content blocks: the JSON text plus
 * optional inline image / audio blocks. No stack traces or extra metadata leak
 * into the response.
 */
export function toCallToolResult(result: AgentToolResult): CallToolResult {
  const content: ContentBlock[] = [];
  if (result.text) content.push({ type: "text", text: result.text });
  for (const image of result.images ?? []) {
    if (!image?.dataBase64 || !image?.mimeType) continue;
    content.push({
      type: "image",
      data: image.dataBase64,
      mimeType: image.mimeType,
      ...(image.label ? { _meta: { label: image.label } } : {})
    });
  }
  if (result.audio?.dataBase64 && result.audio.mimeType) {
    content.push({
      type: "audio",
      data: result.audio.dataBase64,
      mimeType: result.audio.mimeType,
      ...(result.audio.label ? { _meta: { label: result.audio.label } } : {})
    });
  }
  if (content.length === 0) content.push({ type: "text", text: "" });
  return result.isError ? { content, isError: true } : { content };
}

/** Human-readable (single message, no stack) tool error text. */
export function formatAgentToolError(error: unknown): string {
  let message: string;
  if (error instanceof Error) message = error.message || error.name;
  else if (typeof error === "string") message = error;
  else message = "未知错误";
  message = message.trim();
  if (!message) message = "未知错误";
  if (message.length > 4000) message = `${message.slice(0, 4000)}…`;
  return `工具执行失败：${message}`;
}

function errorMessageOnly(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function registerAgentTool(
  server: McpServer,
  tool: AgentToolDefinition,
  resolveContext: McpContextProvider
): void {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema as unknown as AnySchema,
      annotations: buildToolAnnotations(tool)
    },
    async (args: unknown) => {
      try {
        const context = await resolveContext();
        const input = (args ?? {}) as Record<string, unknown>;
        const result = await tool.handler(input, context);
        return toCallToolResult(result);
      } catch (error) {
        // Log only the message; never echo a provider key or a stack to clients.
        console.error(`[mcp] tool ${tool.name} failed: ${errorMessageOnly(error)}`);
        const content: ContentBlock[] = [{ type: "text", text: formatAgentToolError(error) }];
        return { content, isError: true };
      }
    }
  );
}

/**
 * Registers the read-only NovaFlow resources:
 *  - novaflow://node-catalog (static)
 *  - novaflow://workflows/{workflowId}
 *  - novaflow://runs/{runId}
 */
export async function registerNovaFlowResources(
  server: McpServer,
  resolveContext: McpContextProvider,
  options: McpResourceOptions = {}
): Promise<void> {
  if (options.catalog !== false) {
    server.registerResource(
      "node-catalog",
      NODE_CATALOG_URI,
      {
        title: "NovaFlow 节点与模板目录",
        description: "全部节点类型、端口、默认配置、允许的额外输入类型以及内置工作流模板。",
        mimeType: "application/json"
      },
      async (uri) => {
        const { getAgentNodeCatalog, getAgentWorkflowTemplates } = await import("./catalog");
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(
                { nodes: getAgentNodeCatalog(), templates: getAgentWorkflowTemplates() },
                null,
                2
              )
            }
          ]
        };
      }
    );
  }

  if (options.workflows !== false) {
    server.registerResource(
      "workflow",
      new ResourceTemplate(WORKFLOW_RESOURCE_TEMPLATE, { list: undefined }),
      {
        title: "NovaFlow 工作流",
        description: "按 workflowId 读取工作流 Graph、版本号、名称等元数据。",
        mimeType: "application/json"
      },
      async (uri, variables) => {
        const workflowId = String(variables.workflowId ?? "").trim();
        if (!workflowId) throw new Error("缺少 workflowId");
        const { getAgentWorkflow } = await import("./workflow-service");
        const context = await resolveContext();
        const workflow = await getAgentWorkflow(context.actor, workflowId);
        return {
          contents: [
            { uri: uri.href, mimeType: "application/json", text: JSON.stringify(workflow, null, 2) }
          ]
        };
      }
    );
  }

  if (options.runs !== false) {
    server.registerResource(
      "run",
      new ResourceTemplate(RUN_RESOURCE_TEMPLATE, { list: undefined }),
      {
        title: "NovaFlow 运行记录",
        description: "按 runId 读取运行状态、进度、事件与输出资产。",
        mimeType: "application/json"
      },
      async (uri, variables) => {
        const runId = String(variables.runId ?? "").trim();
        if (!runId) throw new Error("缺少 runId");
        const { getAgentRun } = await import("./run-service");
        const context = await resolveContext();
        const run = await getAgentRun(context.actor, runId);
        return {
          contents: [
            { uri: uri.href, mimeType: "application/json", text: JSON.stringify(run, null, 2) }
          ]
        };
      }
    );
  }
}

/**
 * Creates the NovaFlow MCP server: every tool in the shared registry,
 * annotated for MCP clients, plus the node catalog and workflow/run resources.
 * The server is not connected yet; pass it to a transport via `server.connect`.
 */
export async function createNovaFlowMcpServer(
  options: CreateNovaFlowMcpServerOptions = {}
): Promise<McpServer> {
  const server = new McpServer(
    {
      name: options.name || MCP_SERVER_NAME,
      version: options.version || MCP_SERVER_VERSION
    },
    { instructions: options.instructions ?? MCP_SERVER_INSTRUCTIONS }
  );
  const tools = options.tools ?? (await import("./tool-registry")).AGENT_TOOLS;
  const resolveContext = toContextProvider(options.context);
  for (const tool of tools) registerAgentTool(server, tool, resolveContext);
  if (options.resources !== false) {
    const resources: McpResourceOptions =
      options.resources && typeof options.resources === "object" ? options.resources : {};
    await registerNovaFlowResources(server, resolveContext, resources);
  }
  return server;
}
