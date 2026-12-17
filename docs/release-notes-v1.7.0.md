# NovaFlow Studio v1.7.0

本版本引入完整的 Agent 能力：本地桌面版 MCP 服务器，以及 Web / 桌面 Studio 内的 LangChain.js AI 工作流助手。

## 本地版 MCP 服务

- 管理后台新增「MCP 服务」页面：一键开启/停用、轮换 Token、显示连接配置。
- 全传输兼容：**Streamable HTTP**、旧版 **SSE** 与 **stdio** 桥接；支持 Bearer Token 与 `?token=`。
- 18 个工具覆盖完整视频生成流程：工作流查询/创建/补丁/校验/更新/删除，节点目录与模型目录，资产列表/导入/检查/删除，运行启动/等待/取消/详情/列表。
- `inspect_asset` 支持图片预览、视频采样帧与音频内容返回，便于外部 Agent 理解素材。
- 提供 `novaflow://node-catalog`、工作流与运行资源模板。
- MCP 仅本地桌面版可用；Web 模式所有 MCP 入口返回 404。服务只监听本机，token 鉴权，停用或轮换会断开已有会话。

## Web / 桌面 AI 助手

- 新增管理员「AI 助手」设置（`/settings/agent`）：支持 OpenAI 兼容、DeepSeek、通义千问 / DashScope、Moonshot、SiliconFlow、OpenRouter、Anthropic Claude、Google Gemini、Ollama 与自定义 OpenAI 兼容服务。
- API Key 服务端 AES-256-GCM 加密保存，读取接口不返回明文；可设置 Temperature、视觉/音频能力、启用与默认模型。
- Studio 标题栏新增「AI 助手」面板：
  - 输入需求，可关联资产（也可自动匹配画布/需求中提及的素材）。
  - 基于当前画布快照，通过只读工具读取节点目录、模型、资产与运行记录，生成 **2–3 套可执行工作流方案**。
  - 每套方案展示标题、摘要、亮点、节点/连接数量和基于版本；**用户点击「应用此方案」后**才进入画布、写入撤销栈并保存。
  - 支持对话历史、方案 applied 状态与持久化。
- 多模态：模型支持视觉时自动附带图片/视频采样帧；支持音频时附音频内容块；否则仅提供元数据。
- 生成阶段绝不暴露写工具或执行工具；方案 operations 在服务器副本上以 `GraphSchema` 校验后才提供；版本冲突返回 409，应用前提示画布版本变化。
- 新增 `agent_llm_profiles`、`agent_conversations`、`agent_messages`、`agent_solutions` 数据表，以及 LLM 管理、可用性、方案生成、对话查询、方案状态等 API。

## 验证

- `pnpm typecheck`、`pnpm test`（19 个测试文件、182 个测试）、`pnpm build` 通过。
- Electron MCP E2E：Streamable HTTP、旧版 SSE、stdio 三种传输均成功；通过 MCP 导入图片 → 创建/补丁工作流 → 校验 → 启动运行 → 等待完成 → 读取输出 → 清理，并验证 `inspect_asset` 返回图片内容与本地路径、未授权 401、Token/设置接口与 UI。
- Electron UI E2E：AI 助手设置页、MCP 设置页启停与连接配置、Studio AI 助手面板与模型可用性均通过。
- Web Agent E2E（mock OpenAI-compatible 服务）：需求生成 2 套方案 → 选择应用 → 画布 graph 更新并保存 → 对话/方案持久化，且未泄露密钥。
- 默认 `novaflow` Docker 栈重建验证：Web 端 AI 设置/可用性/LLM Profile API 正常；MCP 页面在 Web 重定向、MCP API 全部 404；API Key 不返回浏览器。
- Windows x64 NSIS 安装包本地构建与打包应用 MCP/Agent 集成测试通过。
- macOS x64 / arm64 DMG 通过真实 GitHub Actions macOS runner 构建、ad-hoc 签名与 runtime smoke 校验。
