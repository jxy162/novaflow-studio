# NovaFlow Studio

轻量、自托管的节点式 AI 视频生成工作台。把 Prompt、参考图、视频模型、拼接、抽帧和输出组织成可复用 DAG，在浏览器里完成从创意到成片的整个流程。

> 设计参考了 ReUI 的现代组件质感与 LibTV 的创作工作台信息架构，但代码、交互和执行引擎均为独立实现。
![NovaFlow Studio 工作流编辑器](docs/studio.png)

<p align="center"><a href="docs/provider-profiles.png">模型配置</a> · <a href="docs/provider-presets.png">配置预设</a> · <a href="docs/provider-model-discovery.png">拉取模型列表</a> · <a href="docs/image-input-sources.png">多来源图片输入</a> · <a href="docs/admin.png">管理后台</a> · <a href="docs/admin-users.png">用户管理</a> · <a href="docs/account.png">账户设置</a> · <a href="docs/dashboard.png">项目概览</a> · <a href="docs/assets.png">资产库</a> · <a href="docs/register.png">注册页</a></p>

## 核心能力

- **可视化节点编辑器**：基于 React Flow，支持拖拽、连线、多选、撤销/重做、自动布局、JSON 导出与自动保存；支持自定义输入/输出端口、平滑曲线连线、节点旁浮窗编辑与聚焦放大编辑视图。
- **真实异步执行**：PostgreSQL 持久队列 + 独立 Worker，支持并发、进度、实时日志、取消、崩溃恢复。
- **多模型适配器**：内置 fal.ai、Replicate、Runway，并提供通用 HTTP 创建任务/轮询状态适配器，同时支持文生视频、图生视频、文生图片与图生图片。
- **全屏剪辑工作台**：正常模式检查器保持 400px 紧凑浮窗，节点拖拽时自动收起、落点后重新避让；剪辑/拼接节点可进入独立全屏剪辑工作台，提供真实素材预览、项目媒体池、片段分割/复制/删除、拖动重排、修剪手柄、播放头设为入点/出点、变速、音量/静音、转场、多轨原声与背景音乐、导出设置、撤销/重做、自动保存与 100%–800% 时间线缩放。时间线段支持显式 `sourceIndex`，同一源可拆分或重复使用，旧版配置保持按位兼容。
- **3D 运镜预演台**：用 Three.js 构建拟物摄影棚场景，在节点内嵌 3D 视图中设计机位关键帧、目标点与轨迹，播放时展示摄影机位置与已行进轨迹，预演后可烘焙为镜头运动；正常模式保持 400px 紧凑检查器，可进入覆盖整屏的全屏预演，Esc 从输入控件内也可收起并恢复。
- **分镜表**：新增独立分镜表工作区与编辑页，可从 Markdown 自动识别分镜（表格、镜头标题 + 字段块、编号标题回退），支持导入预览、逐镜编辑、自动保存、Markdown 导出与携带人物/白模快照的 JSON 分镜包往返；有未匹配名称警告与版本冲突保护。详见 [前期设定文档](docs/preproduction.md)。
- **人物定义与白模设计**：人物定义支持从素材库引用最多 8 张参考图（可设主参考图）、外貌/服装/性格/身份与人物关系；白模设计在俯视舞台上拖动人物与相机，设置朝向、姿态、景深、机位与 FOV，自动推导左右/前后/距离关系。选用后在视频生成节点的「人物与白模」区引用，Worker 会把人物设定、关系与白模站位注入 prompt，并按策略选择一个参考图。详见 [前期设定文档](docs/preproduction.md)。
- **工作流分享与自定义批量添加节点**：工作流可导出为 `.novaflow.json` 分享文件并导入为新项目（兼容旧版导出、支持文件/拖拽/粘贴、格式校验、素材缺失提示）；节点面板支持自定义批量添加任意节点类型、数量与初始内容。详见 [编辑体验文档](docs/editor-ux.md) 与 [工作流分享文档](docs/workflow-sharing.md)。
- **团队与协作**：团队空间、成员角色、工作流共享、实时在线状态与多人共同编辑。
- **自定义存储**：Web 管理员可在 `/settings/storage` 设置工作流快照、生成视频、上传与缩略图的存储目录；桌面版可在「管理后台 → 本地存储」分别配置资产库内容保存位置与工作流保存位置，并在修改时安全迁移现有文件，线上 Web 端行为保持不变。
- **MCP 服务（本地版）**：桌面版「管理后台 → MCP 服务」可开启本地 MCP，支持 Streamable HTTP、旧版 SSE 与 stdio 桥接；外部 Agent 可读取素材、修改工作流与时间轴、导入素材、启动/等待/取消视频生成并取回结果，支持图片、视频抽帧与音频内容查看。详见 [Agent 接入文档](docs/agent.md)。
- **AI 助手（Web / 桌面）**：管理员可在「AI 助手」配置多家 LLM 服务（OpenAI 兼容、DeepSeek、DashScope、Moonshot、SiliconFlow、OpenRouter、Anthropic、Google Gemini、Ollama 与自定义）；Studio 内按需求生成 2–3 套可执行工作流方案，由用户选择后应用到画布，支持只读工具调用、多模态素材理解、人物/白模上下文与对话历史。**AI 助手独有「分镜成片」**：从分镜编辑器或 AI 面板选择/粘贴分镜内容，自动补全每镜提示词并转化为分镜表 + 逐镜头视频 → 剪辑 → 输出工作流，应用时同步落库（无 LLM 时自动使用本地提示词模板）。详见 [Agent 接入文档](docs/agent.md) 与 [前期设定文档](docs/preproduction.md)。
- **Provider Profiles**：参考 CC Switch 的配置方案，提供预设模板、配置档案、模型目录、默认配置切换、复制与排序。
- **自定义 API**：通过 JSON 模板定义创建请求、状态路径、成功/失败值、结果路径和占位符，无需改代码。
- **媒体处理**：ffmpeg 视频拼接、抽帧、缩略图；支持视频 Range 播放。
- **生产基础设施**：AES-256-GCM 密钥加密、HttpOnly 会话、Docker Compose、健康检查、持久卷、CI。
- **完整资产管理**：上传、浏览、预览、下载、删除参考图与生成结果。
- **多来源图片输入**：支持文件上传、拖拽、剪贴板、资产库、互联网 URL、Data URL/Base64，并可把远程图片转存为签名资产。
- **多用户与权限**：用户名注册、登录、账号启停、管理员/普通用户角色、数据归属隔离。
- **Token 统计与配额**：优先读取模型 API 返回的 Token；未返回时透明估算，并支持账号配额。
- **管理员后台**：实时队列、全局生成历史、Token 排行、用户管理和 GitHub 风格活跃度热力图。
- **个人账户页**：资料维护、密码修改、Token 用量、配额进度和最近生成记录。

## 技术栈

- Next.js 16 / React 19 / TypeScript
- Tailwind CSS 4
- React Flow (`@xyflow/react`)
- PostgreSQL 16
- 独立 Node Worker + pg 队列
- ffmpeg / ffprobe
- Docker Compose

## Windows 桌面版

[下载最新 Windows 安装包](https://github.com/jxy162/novaflow-studio/releases/latest)

桌面安装版无需 Docker、Node.js 或 PostgreSQL，安装后可直接运行：

- 不提供注册、登录、用户管理和账户设置。
- 单机单用户，数据和媒体保存在 `%APPDATA%\NovaFlow Studio`。
- 可在「管理后台 → 本地存储」分别设置**资产库内容保存位置**与**工作流保存位置**，修改位置时自动迁移并校验现有文件；具体说明见 [桌面版文档](docs/desktop.md#本地存储位置与迁移)。
- 保留工作流、模型配置、模型列表拉取、队列监控、生成历史、Token 用量统计。
- 内置 PostgreSQL、Worker、ffmpeg 与 ffprobe。
- 安装后创建桌面和开始菜单快捷方式。

开发构建命令：

```powershell
pnpm install
pnpm desktop:run
pnpm desktop:dist
```

安装包输出到 `release/NovaFlow-Studio-Setup-<version>.exe`。`v1.11.0` 的 Windows 安装包约 205 MB，安装包、可执行文件、桌面/开始菜单快捷方式、任务栏、窗口和页面 Logo 均使用同一套品牌图标。

> 自动更新：Windows 安装版会从 GitHub Releases 检查更新，支持后台下载、应用内进度显示、退出时自动安装，以及「关于与更新」页面手动检查。
> 升级说明：`v1.5.7` 安装器会自动关闭旧实例，并使用 Windows 长路径前缀清理早期版本遗留的 `.pnpm` 目录，已实测 `1.4.2 → 1.5.7` 覆盖升级通过。只有在安装目录处于异常损坏状态、自动清理仍失败时，才需要先手动运行旧版 `Uninstall NovaFlow Studio.exe /S`。

## 快速开始

环境要求：Docker Desktop 或 Docker Engine + Compose、Node.js 22+、pnpm 10+。

```bash
pnpm install
pnpm run setup
docker compose up -d --build
```

`pnpm run setup` 会生成 `.env`，创建随机数据库密码、会话密钥、视频密钥加密密钥和管理员密码，并只在终端打印一次登录凭据。

打开 `http://localhost:3000`，使用管理员用户名 `admin`（或 `ADMIN_EMAIL`）和生成的密码登录。注册页支持用户名 + 密码创建普通用户。

### 重要：公网地址

图生视频时，模型服务需要拉取你上传的参考图。部署后请把 `.env` 中的 `PUBLIC_APP_URL` 改成模型服务可访问的公网 HTTPS 地址：

```env
PUBLIC_APP_URL=https://video.example.com
```

修改后重启：

```bash
docker compose up -d --force-recreate web worker
```

本地 `http://localhost:3000` 只能用于文生视频或提供公网图片 URL 的场景。

## 账号、Token 与管理员后台

| 能力 | 说明 |
| --- | --- |
| 注册 | 用户名 + 密码，默认自动登录；可通过 `ALLOW_REGISTRATION=false` 关闭 |
| 角色 | `admin` 管理全局；`user` 仅访问自己的工作流、运行和资产 |
| Token | `provider` 表示模型 API 返回；`estimated` 表示按中英文长度透明估算 |
| 配额 | 管理员可为用户设置 `token_limit`，`0` 表示不限；耗尽后阻止新任务 |
| 用户管理 | 创建账号、调整角色、启用/停用、重置密码和 Token 配额 |
| 活跃热力图 | 管理员后台按天展示最近 365 天生成次数和 Token 消耗 |

注册用户默认使用 `DEFAULT_TOKEN_LIMIT` 作为初始配额。管理员在 `/admin` 监控实时队列、生成历史与用户排行，在 `/admin/users` 管理账号；普通用户在 `/account` 查看自己的资料与用量。团队与共享工作流在 `/teams` 管理，工作流内的「共享」按钮可邀请协作者。管理员可在 `/settings/storage` 自定义工作流快照、生成视频和媒体目录。

## 连接模型

进入「模型服务」页面，添加以下任一类型：

| 类型 | 说明 | 默认 API |
| --- | --- | --- |
| fal.ai | Queue API，适配 Kling、Veo、Hailuo 等模型 | `https://queue.fal.run` |
| Replicate | 官方模型、社区模型和 deployment | `https://api.replicate.com/v1` |
| Runway | Gen 系列文生视频 / 图生视频 | `https://api.dev.runwayml.com` |
| 自定义 HTTP | 任意“创建任务 → 轮询状态 → 获取结果”REST API | 由配置决定 |

模型配置采用 CC Switch 风格的 Provider Profile：

- **预设模板**：官方服务、Kling/Veo 等模型预设自动填充协议、端点和模型目录。
- **配置档案**：同一预设可创建多份账号配置，API Key 加密保存。
- **模型目录**：每个档案维护模型名称、类型、默认时长、画幅和分辨率。
- **实时拉取模型**：支持从服务商 `/models` 接口获取模型列表，预览筛选后导入档案。
- **官网与文档入口**：每份配置保存服务商官网地址，卡片上可直接打开控制台或文档。
- **默认配置**：一键切换默认 Provider，新视频节点自动引用；已有工作流保持不变。
- **档案管理**：支持复制、排序和独立备注，便于区分生产、测试与不同服务商。

节点中的“模型 ID”由服务商决定，例如 fal 的 `fal-ai/...`、Replicate 的 `owner/name`。不同服务的字段差异可在高级 JSON 中用 `fieldMap` 和 `params` 覆盖。

本地参考图默认由 Worker 在发送前转成模型可读取的格式。阿里云 DashScope / Token Plan 的 `wan` 系列会自动内联为 base64 data URL，桌面版不需要公网地址；其他服务商可在模型配置的「媒体输入」中手动选择 `base64`、`public-url`、`dashscope-upload` 或 `passthrough`，并配置 `publicBaseUrl`、`maxInlineMb` 与上传策略地址。详见 [模型接入文档](docs/providers.md#本地媒体输入参考图--首帧)。

详细协议见 [模型接入文档](docs/providers.md)。

## 节点类型

- **文本提示**：可引用运行输入变量，如 `{{input.style}}`。
- **图片输入**：本地上传、拖拽/剪贴板、资产库、公网 URL、Data URL/Base64；URL 可直用或导入资产库。
- **图片生成**：文生图 / 图生图、模型服务、画幅、宽度、高度、seed 与批量生成。
- **音频输入**：资产库音频或公网 URL，用于背景音乐、旁白与环境音。
- **视频生成**：选择模型服务、模型 ID、时长、画幅、分辨率、seed，并可附加生成阶段运镜提示。
- **视频剪辑**：进入独立全屏剪辑工作台，实时预览、拆分/复制/删除/重排片段，逐片段设置入点、出点、速度、音量、静音与转场，并配置画布、音轨、背景音乐与编码导出参数。
- **运镜设计**：3D 预演台、机位关键帧、目标点、轨迹、FOV 与预设镜头运动。
- **视频拼接**：手动配置画布、适配、转场、音轨、编码与音频参数，保留或混合原声并叠加背景音乐。
- **视频抽帧**：按时间点输出 JPG。
- **输出**：确定工作流最终产出并登记资产。

## 架构

```text
Browser
  │
  ├── Next.js Web ─────── PostgreSQL
  │       │                  │
  │       ├── assets volume  ├── workflows / runs / events / assets
  │       │                  │
  │       └── signed file URLs
  │                          │
  └── Run API ───────────────┤
                             │
                       Worker (pg queue, SKIP LOCKED)
                             │
                    fal / Replicate / Runway / Custom
                             │
                    ffmpeg + persistent media volume
```

更完整的设计说明见 [架构文档](docs/architecture.md)。

## 本地开发

1. 复制环境变量：

```bash
cp .env.example .env.local
```

2. 启动 PostgreSQL：

```bash
docker compose -f docker-compose.dev.yml up -d db
```

3. 将 `.env.local` 中的 `DATABASE_URL` 改为：

```env
DATABASE_URL=postgresql://novaflow:change-me@127.0.0.1:5432/novaflow
STORAGE_DIR=./data
```

4. 生成随机密钥并执行迁移：

```bash
pnpm build
pnpm db:migrate
```

5. 分别启动 Web 与 Worker：

```bash
pnpm dev
pnpm dev:worker
```

## 验证

```bash
pnpm typecheck
pnpm test
pnpm build
```

## 生产部署建议

- 使用 Caddy、Nginx 或 Traefik 终止 TLS，并设置正确的 `PUBLIC_APP_URL`。
- 为 `/data` 使用独立磁盘或对象存储挂载；定期备份 PostgreSQL 与媒体目录。
- 单实例默认支持多 Worker 并发，依靠 PostgreSQL `FOR UPDATE SKIP LOCKED` 安全抢占任务。
- 不要把 `.env`、数据库备份或媒体目录提交到 Git。
- 如需对象存储或 OIDC/企业 SSO，可在现有 `users`、`assets` 和会话层上继续扩展。

详见 [部署文档](docs/deployment.md) 与 [安全说明](SECURITY.md)。

## License

MIT
