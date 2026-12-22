import { z } from "zod";
import type { SessionUser } from "@/lib/auth";
import { GraphSchema, generationSummary } from "@/lib/workflow";
import type { WorkflowGraph, WorkflowNodeType } from "@/lib/types";
import { NODE_TYPES } from "@/lib/types";
import { withStorageMutationAccess } from "@/lib/storage-lock";
import { getAgentNodeCatalog, getAgentWorkflowTemplates, listAgentMediaProviders } from "./catalog";
import {
  deleteAgentAsset,
  importAgentAssetFromDataUrl,
  importAgentAssetFromPath,
  importAgentAssetFromUrl,
  inspectAgentAsset,
  listAgentAssets
} from "./asset-service";
import {
  cancelAgentRun,
  getAgentRun,
  listAgentRuns,
  startAgentRun,
  waitForAgentRun
} from "./run-service";
import {
  createAgentWorkflow,
  deleteAgentWorkflow,
  getAgentWorkflow,
  listAgentWorkflows,
  updateAgentWorkflow
} from "./workflow-service";
import {
  AgentWorkflowOperationsSchema,
  applyWorkflowOperations,
  describeWorkflowGraph
} from "./workflow-ops";

export type AgentToolEffect = "read" | "write" | "execute";

export type AgentToolContext = {
  actor: SessionUser;
  isDesktop: boolean;
  allowLocalFilePaths: boolean;
};

export type AgentToolResult = {
  text: string;
  data?: unknown;
  images?: Array<{ mimeType: string; dataBase64: string; label: string }>;
  audio?: { mimeType: string; dataBase64: string; label: string };
  isError?: boolean;
};

export type AgentToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  effect: AgentToolEffect;
  destructive?: boolean;
  handler: (input: any, context: AgentToolContext) => Promise<AgentToolResult>;
};

const jsonText = (data: unknown) => JSON.stringify(data, null, 2);

const workflowIdSchema = z.string().min(1).describe("工作流 ID");
const runIdSchema = z.string().min(1).describe("运行记录 ID");
const workflowTemplateSchema = z
  .enum(["blank", "text-to-video", "image-to-video", "image-generation", "multi-shot", "camera-move"])
  .describe("内置模板；不提供 graph 时使用");

async function wrapped<T>(fn: () => Promise<T>): Promise<T> {
  return withStorageMutationAccess(fn);
}

export const AGENT_TOOLS: AgentToolDefinition[] = [
  {
    name: "list_workflows",
    title: "列出工作流",
    description: "列出当前用户可访问的工作流（ID、名称、描述、版本、最近运行次数）。",
    inputSchema: z.object({
      query: z.string().max(100).optional(),
      limit: z.number().int().min(1).max(100).optional()
    }),
    effect: "read",
    async handler(input, context) {
      const data = await listAgentWorkflows(context.actor, input);
      return { text: jsonText(data), data };
    }
  },
  {
    name: "get_workflow",
    title: "读取工作流",
    description: "读取指定工作流的完整 Graph（nodes/edges）、版本号、名称、描述和快照路径。编辑前先读取。",
    inputSchema: z.object({ workflowId: workflowIdSchema }),
    effect: "read",
    async handler(input, context) {
      const data = await getAgentWorkflow(context.actor, input.workflowId);
      return { text: jsonText(data), data };
    }
  },
  {
    name: "get_node_catalog",
    title: "节点与模板目录",
    description:
      "返回所有节点类型、端口、默认配置、允许的额外输入类型、工作流模板。设计或修改工作流前读取此目录，不要编造节点类型或配置字段。",
    inputSchema: z.object({}),
    effect: "read",
    async handler() {
      const data = { nodes: getAgentNodeCatalog(), templates: getAgentWorkflowTemplates() };
      return { text: jsonText(data), data };
    }
  },
  {
    name: "list_providers",
    title: "列出媒体模型服务",
    description:
      "列出已配置的图片/视频生成服务及其可用模型（不含任何密钥）。设置 imageGen/video 节点时需要 providerId、model 以及模型支持的参数。",
    inputSchema: z.object({}),
    effect: "read",
    async handler() {
      const data = await listAgentMediaProviders();
      return { text: jsonText(data), data };
    }
  },
  {
    name: "list_assets",
    title: "列出资产",
    description: "列出可访问的资产（上传图片/视频/音频与生成结果）。可按 kind 或名称关键词过滤。",
    inputSchema: z.object({
      kind: z.enum(["image", "video", "audio", "other"]).optional(),
      query: z.string().max(100).optional(),
      limit: z.number().int().min(1).max(200).optional()
    }),
    effect: "read",
    async handler(input, context) {
      const data = await listAgentAssets(context.actor, input);
      return { text: jsonText(data), data };
    }
  },
  {
    name: "inspect_asset",
    title: "查看素材内容",
    description:
      "查看资产元数据并获取画面：图片返回缩略图，视频返回最多 3 帧采样画面，音频返回元数据（可选内联音频）。本地 MCP 模式额外返回 localPath，可用外部工具读取完整文件。",
    inputSchema: z.object({
      assetId: z.string().min(1),
      includeFrames: z.boolean().optional().describe("视频是否抽帧，默认 true"),
      includeAudio: z.boolean().optional().describe("音频是否内联 base64（<=12MB）"),
      maxFrames: z.number().int().min(1).max(4).optional()
    }),
    effect: "read",
    async handler(input, context) {
      const data = await inspectAgentAsset(context.actor, input.assetId, {
        localPath: context.isDesktop && context.allowLocalFilePaths,
        includeFrames: input.includeFrames !== false,
        includeAudio: input.includeAudio === true,
        maxFrames: input.maxFrames
      });
      const { images, audio, ...meta } = data;
      return {
        text: jsonText({
          ...meta,
          mediaNote: images.length ? `附带 ${images.length} 个图片内容块` : "无图片内容块",
          audioNote: audio ? "附带 1 个音频内容块" : undefined
        }),
        data: meta,
        images: images.map((image) => ({ mimeType: image.mimeType, dataBase64: image.dataBase64, label: image.label })),
        audio: audio ? { mimeType: audio.mimeType, dataBase64: audio.dataBase64, label: audio.label } : undefined
      };
    }
  },
  {
    name: "validate_workflow",
    title: "校验工作流",
    description: "用项目 GraphSchema 校验 graph 或已保存的 workflowId；返回是否有效及错误信息。",
    inputSchema: z.object({
      workflowId: z.string().optional(),
      graph: z.record(z.string(), z.unknown()).optional()
    }),
    effect: "read",
    async handler(input, context) {
      let graph = input.graph as WorkflowGraph | undefined;
      if (!graph && input.workflowId) graph = (await getAgentWorkflow(context.actor, input.workflowId)).graph as WorkflowGraph;
      if (!graph) throw new Error("请提供 graph 或 workflowId");
      const parsed = GraphSchema.safeParse(graph);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
        const data = { valid: false, issues };
        return { text: jsonText(data), data };
      }
      const data = { valid: true, generation: generationSummary(parsed.data), summary: describeWorkflowGraph(parsed.data as WorkflowGraph) };
      return { text: jsonText(data), data };
    }
  },
  {
    name: "create_workflow",
    title: "新建工作流",
    description:
      "创建新工作流并保存快照。可只传 name + template，或传完整 graph（nodes/edges，节点 data 包含 label/config/extraPorts）。返回 workflowId、version 与 graph。",
    inputSchema: z.object({
      name: z.string().min(1).max(100),
      description: z.string().max(500).optional(),
      template: workflowTemplateSchema.optional(),
      graph: z.record(z.string(), z.unknown()).optional().describe("完整的 {nodes:[], edges:[]}；与 template 二选一")
    }),
    effect: "write",
    async handler(input, context) {
      const data = await wrapped(() =>
        createAgentWorkflow(context.actor, {
          name: input.name,
          description: input.description,
          template: input.template,
          graph: input.graph as WorkflowGraph | undefined
        })
      );
      return { text: jsonText(data), data };
    }
  },
  {
    name: "patch_workflow",
    title: "以操作修改工作流",
    description:
      "对现有工作流执行一组结构化操作，校验后保存。操作类型：add_node、update_node、remove_node、connect、disconnect、auto_layout。修改前先 get_workflow 取得 baseVersion。",
    inputSchema: z.object({
      workflowId: workflowIdSchema,
      baseVersion: z.number().int().positive(),
      operations: AgentWorkflowOperationsSchema
    }),
    effect: "write",
    async handler(input, context) {
      const current = await getAgentWorkflow(context.actor, input.workflowId);
      if (current.version !== input.baseVersion) {
        throw new Error(`版本冲突：当前版本为 ${current.version}，请重新读取工作流`,);
      }
      const applied = applyWorkflowOperations(current.graph as WorkflowGraph, input.operations);
      const updated = await wrapped(() =>
        updateAgentWorkflow(context.actor, {
          workflowId: input.workflowId,
          baseVersion: input.baseVersion,
          graph: applied.graph
        })
      );
      const data = { workflow: updated, appliedOperations: applied.summary };
      return { text: jsonText(data), data };
    }
  },
  {
    name: "update_workflow",
    title: "更新工作流",
    description:
      "更新工作流名称/描述或整体替换 graph。修改 graph 时必须提供与当前一致的 baseVersion；冲突时返回当前版本。优先使用 patch_workflow 做局部修改。",
    inputSchema: z.object({
      workflowId: workflowIdSchema,
      baseVersion: z.number().int().positive().optional(),
      name: z.string().min(1).max(100).optional(),
      description: z.string().max(500).optional(),
      graph: z.record(z.string(), z.unknown()).optional()
    }),
    effect: "write",
    async handler(input, context) {
      const data = await wrapped(() =>
        updateAgentWorkflow(context.actor, {
          workflowId: input.workflowId,
          baseVersion: input.baseVersion,
          name: input.name,
          description: input.description,
          graph: input.graph as WorkflowGraph | undefined
        })
      );
      return { text: jsonText(data), data };
    }
  },
  {
    name: "delete_workflow",
    title: "删除工作流",
    description: "删除指定工作流及其快照文件；不可恢复。仅在用户明确要求删除时使用。",
    inputSchema: z.object({ workflowId: workflowIdSchema }),
    effect: "write",
    destructive: true,
    async handler(input, context) {
      const data = await wrapped(() => deleteAgentWorkflow(context.actor, input.workflowId));
      return { text: jsonText(data), data };
    }
  },
  {
    name: "import_asset",
    title: "导入素材",
    description:
      "将图片/视频/音频导入资产库。本地 MCP 可用 filePath 读取本机文件；Web 端只能用 url 或 dataUrl。返回资产 ID、url 与元数据。",
    inputSchema: z.object({
      filePath: z.string().optional().describe("本地绝对路径（仅本地桌面 MCP 可用）"),
      url: z.string().url().optional(),
      dataUrl: z.string().optional(),
      name: z.string().max(180).optional()
    }),
    effect: "write",
    async handler(input, context) {
      if (input.filePath) {
        if (!context.allowLocalFilePaths) throw new Error("当前环境不允许读取本地文件路径，请使用 url 或 dataUrl");
        const data = await wrapped(() => importAgentAssetFromPath(context.actor, input.filePath, input.name));
        return { text: jsonText(data), data };
      }
      if (input.url) {
        const data = await wrapped(() => importAgentAssetFromUrl(context.actor, input.url));
        return { text: jsonText(data), data };
      }
      if (input.dataUrl) {
        const data = await wrapped(() => importAgentAssetFromDataUrl(context.actor, input.dataUrl, input.name));
        return { text: jsonText(data), data };
      }
      throw new Error("请提供 filePath、url 或 dataUrl 之一");
    }
  },
  {
    name: "delete_asset",
    title: "删除资产",
    description: "删除资产记录与对应文件；不可恢复。仅在用户明确要求删除时使用。",
    inputSchema: z.object({ assetId: z.string().min(1) }),
    effect: "write",
    destructive: true,
    async handler(input, context) {
      const data = await wrapped(() => deleteAgentAsset(context.actor, input.assetId));
      return { text: jsonText(data), data };
    }
  },
  {
    name: "start_run",
    title: "启动视频生成任务",
    description:
      "启动一次异步工作流运行，返回 runId。后续用 get_run / wait_for_run 跟踪进度和取回生成资产。启动前请先保存并校验工作流。",
    inputSchema: z.object({
      workflowId: workflowIdSchema,
      input: z.record(z.string(), z.unknown()).optional().describe("运行输入变量，可为空对象")
    }),
    effect: "execute",
    async handler(input, context) {
      const data = await wrapped(() => startAgentRun(context.actor, input.workflowId, input.input || {}));
      return { text: jsonText(data), data };
    }
  },
  {
    name: "get_run",
    title: "查看任务状态与输出",
    description: "获取运行状态、进度、错误、节点日志事件（默认最近 100 条）以及该运行生成的资产（含可访问 URL）。",
    inputSchema: z.object({
      runId: runIdSchema,
      eventLimit: z.number().int().min(1).max(500).optional()
    }),
    effect: "read",
    async handler(input, context) {
      const data = await getAgentRun(context.actor, input.runId, { eventLimit: input.eventLimit });
      return { text: jsonText(data), data };
    }
  },
  {
    name: "wait_for_run",
    title: "等待任务完成",
    description:
      "轮询直到运行结束或达到 timeoutSeconds（1-60 秒，默认 25）。返回 run、events、assets 与 timedOut；如仍 running 可再次调用。",
    inputSchema: z.object({
      runId: runIdSchema,
      timeoutSeconds: z.number().int().min(1).max(60).optional(),
      pollIntervalMs: z.number().int().min(200).max(5000).optional()
    }),
    effect: "read",
    async handler(input, context) {
      const data = await waitForAgentRun(context.actor, input.runId, {
        timeoutSeconds: input.timeoutSeconds,
        pollIntervalMs: input.pollIntervalMs
      });
      return { text: jsonText(data), data };
    }
  },
  {
    name: "list_runs",
    title: "列出运行记录",
    description: "列出当前用户可访问的运行记录，可按 workflowId 过滤。",
    inputSchema: z.object({
      workflowId: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional()
    }),
    effect: "read",
    async handler(input, context) {
      const data = await listAgentRuns(context.actor, { workflowId: input.workflowId, limit: input.limit });
      return { text: jsonText(data), data };
    }
  },
  {
    name: "cancel_run",
    title: "取消运行",
    description: "请求取消指定运行；排队中的任务会立即取消，运行中的任务由 Worker 尽快停止。",
    inputSchema: z.object({ runId: runIdSchema }),
    effect: "execute",
    destructive: true,
    async handler(input, context) {
      const data = await wrapped(() => cancelAgentRun(context.actor, input.runId));
      return { text: jsonText(data), data };
    }
  }
];

export function getAgentTool(name: string): AgentToolDefinition | undefined {
  return AGENT_TOOLS.find((tool) => tool.name === name);
}
