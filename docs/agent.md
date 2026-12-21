# Agent 能力：本地 MCP 与 Web AI 助手

NovaFlow Studio 提供两种 Agent 接入方式，共用同一套工作流、资产、模型与运行服务：

- **本地版 MCP 服务**：让 Claude Desktop、Cursor、Codex 等外部 Agent 连接桌面版，完成从素材导入到视频生成取回的全流程。
- **Web / 桌面 AI 助手**：在 Studio 节点编辑器内按需求生成 2–3 套可执行方案，用户选择一套后应用到画布并保存。

## 一、本地 MCP 服务

### 开启与连接

1. 启动 NovaFlow Studio 桌面版（安装版或开发模式）。
2. 以管理员进入 **管理后台 → MCP 服务**。
3. 点击「开启 MCP 服务」。页面会显示连接配置、访问 Token 与各传输方式的可复制 JSON。
4. 保持 NovaFlow Studio 运行，将配置加入外部 MCP 客户端后重启该客户端。

MCP 仅桌面版提供；Web 部署下 `/settings/mcp` 会跳转至 AI 助手设置，`/api/mcp*` 与 `/api/desktop/mcp` 均返回 404。服务仅接受本机 loopback 请求，并使用开启时生成的随机 Bearer Token 鉴权（也支持 `?token=` 供无法设置请求头的旧客户端使用）。

### 传输方式

| 传输 | 入口 | 说明 |
| --- | --- | --- |
| Streamable HTTP | `/api/mcp` | 现代 MCP 客户端首选；stateful session，支持 `Authorization: Bearer <token>` 或 `?token=` |
| 旧版 SSE | `/api/mcp/sse` + `/api/mcp/sse/messages` | 兼容仅支持 SSE 的客户端；SSE endpoint 事件包含 session 与 token |
| stdio | `desktop/runtime/mcp/stdio.cjs` | 用于只支持 stdio 的客户端；由打包的 NovaFlow 可执行文件以 `ELECTRON_RUN_AS_NODE=1` 启动，通过本机 HTTP MCP 转发 |

页面上的 HTTP 配置示例：

```json
{
  "mcpServers": {
    "novaflow-studio": {
      "url": "http://127.0.0.1:3210/api/mcp?token=<token>"
    }
  }
}
```

stdio 配置由桌面端根据当前安装路径与 Token 自动生成，包含 `command`、`args` 与 `env`（`ELECTRON_RUN_AS_NODE`、`NOVAFLOW_MCP_URL`、`NOVAFLOW_MCP_TOKEN`）。

### 工具

共 18 个工具，覆盖完整视频生成流程：

| 分组 | 工具 |
| --- | --- |
| 读取 | `list_workflows`、`get_workflow`、`get_node_catalog`、`list_providers`、`list_assets`、`inspect_asset`、`validate_workflow`、`list_runs`、`get_run`、`wait_for_run` |
| 工作流编辑 | `create_workflow`、`patch_workflow`（add/update/remove node、connect/disconnect、auto_layout）、`update_workflow`、`delete_workflow` |
| 资产 | `import_asset`（本地文件 / URL / Data URL）、`delete_asset` |
| 运行 | `start_run`、`cancel_run` |

`inspect_asset` 会返回图片缩略图、视频最多 3 帧采样画面与音频元数据（可选择内联音频），使外部 Agent 能理解素材内容；本地模式下还会返回受管文件的 `localPath`。

MCP 资源包括 `novaflow://node-catalog`、`novaflow://workflows/{workflowId}`、`novaflow://runs/{runId}`。`get_node_catalog` 提供节点类型、端口、默认配置和模板；推荐 Agent 先读取目录与可用模型，再创建/修改工作流。

### 典型流程

1. `get_node_catalog` / `list_providers` 了解节点与已配置的视频、图片模型。
2. `import_asset` 导入本地素材，`inspect_asset` 查看画面内容。
3. `create_workflow` / `patch_workflow` 生成或调整节点、连接、时间轴与 3D 运镜配置。
4. `validate_workflow` 校验后 `start_run`，用 `wait_for_run` 或 `get_run` 获取进度、日志与生成资产。
5. 必要时 `cancel_run`；删除类工具仅应在用户明确要求时使用。

### 安全与边界

- 仅本机地址 + Token 校验；开启后才可用。停用或轮换 Token 会断开现有会话。
- 不暴露模型 Provider 密钥、应用密钥或任意文件写入工具；本地文件导入仅桌面版 MCP 可用。
- 工具可启动真实生成任务并产生费用，请只在受信任的 Agent 客户端中配置。
- 工作流修改使用 `baseVersion` 乐观锁并经过 `GraphSchema` 校验；写操作复用存储迁移锁，迁移期间返回 409。

## 二、Web / 桌面 AI 助手

### 管理员配置 LLM 服务

管理员进入 **管理后台 → AI 助手**（`/settings/agent`）：

- 支持预设：OpenAI、DeepSeek、通义千问 / DashScope、Moonshot / Kimi、SiliconFlow、OpenRouter、Anthropic Claude、Google Gemini、Ollama 本地模型、自定义 OpenAI 兼容服务。
- 可配置名称、Provider 类型、Base URL、模型 ID、API Key、Temperature、是否支持视觉 / 音频、是否启用、是否默认。Anthropic 与 Google 也可填写自定义端点。Anthropic 地址留空时，SDK 会依次读取服务进程的 `ANTHROPIC_API_URL`、`ANTHROPIC_BASE_URL`，都未设置时使用官方地址。
- API Key 使用 AES-256-GCM 在服务端加密保存；读取接口只返回 `hasApiKey` 标记，不返回明文。
- Studio 默认使用已启用的默认配置；没有可用配置时，AI 助手会提示先去设置页配置。

### 在 Studio 中使用

1. 打开任意工作流的 Studio，点击标题栏「AI 助手」。
2. 输入视频制作需求；可选「关联素材」选择资产（也可在需求中提及素材名称或 ID，系统会自动关联相关输入资产）。
3. 助手读取当前画布快照、节点目录、模型与素材，调用**只读工具**查询必要信息，生成 2–3 套方案。
4. 每套方案包含标题、思路摘要、亮点、节点/连接数量与基于的版本；用户可展开/比较。
5. 点击「应用此方案」后，方案 graph 才写入当前画布（进入撤销栈并自动保存），同时记录方案为 `applied`。生成阶段不会修改工作流、不会启动任务。
6. 对话与方案持久化在当前工作流/用户下，可通过「历史对话」继续或点击「新对话」重新开始。

### 人物、白模与分镜成片

- 系统提示词会附上当前用户的人物定义与白模设计目录（ID、定位、外貌、关系、站位摘要）。助手生成 `video` 节点时可在 config 中写入 `characterIds`、`whiteModelId`、`referenceSource`，由 Worker 在生成前注入人物设定、关系、白模机位与相对位置；助手不能编造 ID，也不会直接修改人物/白模库。
- 在「分镜成片」选择已有分镜表或粘贴 Markdown。默认只补空白，可选择润色全部镜头或仅用本地模板。通过「查看全部镜头与提示词」搜索镜头、核对画面和提示词来源。没有可用 AI 模型时仍可生成工作流。
- 每个镜头有自己的提示词、视频和剪辑节点。应用时先保存画布，再创建或更新分镜表，最后记录方案状态。原表版本有变化时会另存方案副本。同轮方案共享一张表。助手内的 Ctrl/⌘ + Enter 用于提交需求，不会运行画布。
- 完整说明见 [分镜表、人物定义与白模设计](preproduction.md)。

### 多模态素材理解

- 支持视觉的模型会收到关联资产的图片预览或视频采样帧（最多 4 个资产、每资产 2 张图、合计最多 8 张）。
- 支持音频的模型（`supportsAudio`）会额外收到不超过 12MB 的音频内容块；不支持时只提供元数据。
- 图片/视频/音频均通过安全存储路径读取；不向浏览器或模型暴露 Provider 密钥。

### 编辑安全

- 方案生成阶段绑定给模型的工具经过双重白名单：仅 `effect === "read"` 且属于只读清单的 10 个工具，写操作与运行工具不会暴露给模型。
- 方案中的 operations 由服务器在基线 graph 的副本上执行并通过 `GraphSchema` 校验；无效方案会被过滤或要求模型重试。
- 版本冲突返回 409；应用前若画布版本已变化，方案卡片会提示「画布已变化，应用将覆盖当前图」。
- 会话严格按 `user_id` 隔离，管理员也仅能查看自己的会话；方案状态更新要求工作流写权限且会话属于当前用户。

### API 摘要

- `POST /api/workflows/[id]/agent`：提交 `{ requirement, graph, version, conversationId?, assetIds?, profileId? }`；返回 `conversation`、`userMessage`、`message`/`assistantMessage`、`solutions`、`model`。
- `GET /api/storyboards?view=summary` 返回列表摘要，含 `shotCount`、`totalDurationSeconds` 和 `promptCount`。省略 `view` 保留完整列表格式。
- `POST /api/workflows/[id]/agent/storyboard` 接收 `storyboardId` 或 `storyboardMarkdown`，可附带 `requirement`、`version`、`conversationId`、`profileId` 和 `promptMode`。Studio 默认发送 `missing` 只补空白，`local` 只用模板，`rewrite` 润色全部镜头。旧客户端省略该参数时沿用 `rewrite`。使用 `?view=compact` 时只在 `message.solutions` 返回一次方案和分镜，`message.metadata.promptSources` 与镜头顺序一致。
- `GET /api/workflows/[id]/agent`：无参数返回会话列表；`?conversationId=` 返回消息与方案。
- `PATCH /api/agent/solutions/[id]`：`{ status: "applied" | "dismissed" }`。
- 管理接口：`/api/agent/llm-profiles`（GET/POST）、`/api/agent/llm-profiles/[id]`（PATCH/DELETE）、`/api/agent/availability`（登录用户）。

## 三、已知边界

- Web 助手当前一次请求返回完整方案列表（不逐 token 流式输出），模型调用超时时间为 280 秒；长任务会保持请求并显示生成中状态。
- 方案应用在 Studio 客户端执行并保存，需要用户保持当前画布/登录会话；不会在服务端自动覆盖他人的工作流。
- LLM 需要支持工具（function calling）与结构化输出；不同服务的工具调用兼容性取决于其模型与 API；如模型不支持视觉/音频，请关闭对应能力开关。
- MCP 服务需要本地桌面应用保持运行；退出应用后连接断开，重新打开后客户端需重新连接。
