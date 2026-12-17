# NovaFlow Studio v1.7.1

v1.7.0 Agent 能力的小版本修复，重点补齐自定义 LLM 端点的真实生效路径，并补充多模态与运行诊断的端到端验证。

## 修复

- **Anthropic / Google 自定义 Base URL 生效**：此前「AI 助手」设置页虽允许为这两类 Provider 填写 Base URL，但构建 LangChain 模型时被忽略，实际仍走官方地址。现分别传入：
  - Anthropic → `ChatAnthropic({ anthropicApiUrl })`
  - Google Gemini → `ChatGoogleGenerativeAI({ baseUrl })`
  - 留空仍使用官方默认端点；OpenAI 兼容、Ollama 的自定义 Base URL 行为保持不变。
- 新增 `tests/agent-llm.test.ts`（6 个用例）：覆盖 4 类 Provider 构造、自定义端点、Temperature 钳制、视觉/音频默认值与 Ollama 默认地址。

## 补充验证

- 全量 `pnpm typecheck`、`pnpm test`（**20 个测试文件 / 188 个测试**）、`pnpm build` 通过。
- 打包应用目标复核 E2E（v1.7.0 上执行；v1.7.1 重新打包后复跑）：
  - Web LangChain Agent 携带真实图片资产与 WAV 音频资产：mock OpenAI-compatible 服务实际收到的请求同时包含 `image_url`（JPEG/PNG data URL）与 `input_audio`（base64 音频），且工具列表仍仅有 10 个只读工具 + `extract-agent-proposal`；
  - MCP `inspect_asset`：音频返回 `audio` 内容块及 `{durationSeconds: 0.6, sampleRate: 8000, channels: 1}`；视频导入后抽帧返回 `image` 内容块（160×90、1s）；
  - 失败运行诊断：`start_run` → `wait_for_run` 返回 `status=failed`、可读错误「图片输入节点尚未选择素材或填写 URL」以及 6 条运行事件；`get_run` 可读取同一诊断信息。
- 发布前重新构建并验证：Windows v1.7.1 NSIS 安装包、runtime smoke、打包应用 MCP/Agent E2E；默认 `novaflow` Docker 栈升级到 v1.7.1 并验证 `/api/health`、版本与 Web 隔离；macOS x64 / arm64 由真实 runner 重新构建并上传 Release。
- macOS 构建仍为 ad-hoc 签名，未使用 Apple Developer ID，未通过 Apple 公证。
