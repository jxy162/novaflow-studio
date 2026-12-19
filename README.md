# NovaFlow Studio

轻量、自托管的节点式 AI 视频创作工作台。把分镜、人物设定、白模站位、Prompt、参考图、视频模型、剪辑、拼接、抽帧与输出组织成可复用 DAG，在浏览器里完成从前期设定到成片的整个流程。

**当前版本：v1.11.0**（2026-12-19）· [发布说明](docs/release-notes-v1.11.0.md) · [下载最新版](https://github.com/jxy162/novaflow-studio/releases/latest) · [前期设定文档](docs/preproduction.md)

> 设计参考了 ReUI 的现代组件质感与 LibTV 的创作工作台信息架构，但代码、交互和执行引擎均为独立实现。
![NovaFlow Studio 工作流编辑器](docs/studio.png)

<p align="center"><a href="docs/provider-profiles.png">模型配置</a> · <a href="docs/provider-presets.png">配置预设</a> · <a href="docs/provider-model-discovery.png">拉取模型列表</a> · <a href="docs/image-input-sources.png">多来源图片输入</a> · <a href="docs/admin.png">管理后台</a> · <a href="docs/admin-users.png">用户管理</a> · <a href="docs/account.png">账户设置</a> · <a href="docs/dashboard.png">项目概览</a> · <a href="docs/assets.png">资产库</a> · <a href="docs/register.png">注册页</a></p>

<p align="center"><a href="docs/storyboard-editor.png">分镜表编辑</a> · <a href="docs/character-definitions.png">人物定义</a> · <a href="docs/white-model-designer.png">白模设计</a> · <a href="docs/ai-storyboard-mode.png">AI 分镜成片</a> · <a href="docs/video-workbench.png">剪辑工作台</a></p>

## 核心能力

- **可视化节点编辑器**：基于 React Flow，支持拖拽、连线、多选、撤销/重做、自动布局、JSON 导出与自动保存；支持自定义输入/输出端口、平滑曲线连线、节点旁浮窗编辑与聚焦放大编辑视图。
- **真实异步执行**：PostgreSQL 持久队列 + 独立 Worker，支持并发、进度、实时日志、取消、崩溃恢复。
- **多模型适配器**：内置 fal.ai、Replicate、Runway，并提供通用 HTTP 创建任务/轮询状态适配器，同时支持文生视频、图生视频、文生图片与图生图片。
- **全屏剪辑工作台**：正常模式检查器保持 400px 紧凑浮窗，节点拖拽时自动收起、落点后重新避让；剪辑/拼接节点可进入独立全屏剪辑工作台，提供真实素材预览、项目媒体池、片段分割/复制/删除、拖动重排、修剪手柄、播放头设为入点/出点、变速、音量/静音、转场、多轨原声与背景音乐、导出设置、撤销/重做、自动保存与 100%–800% 时间线缩放。时间线段支持显式 `sourceIndex`，同一源可拆分或重复使用，旧版配置保持按位兼容。
- **3D 运镜预演台**：用 Three.js 构建拟物摄影棚场景，在节点内嵌 3D 视图中设计机位关键帧、目标点与轨迹，播放时展示摄影机位置与已行进轨迹，预演后可烘焙为镜头运动；正常模式保持 400px 紧凑检查器，可进入覆盖整屏的全屏预演，Esc 从输入控件内也可收起并恢复。
- **前期设定与 AI 分镜成片（v1.11.0）**：独立分镜表、人物定义与白模设计工作区；Markdown 自动识别/导入导出分镜，人物参考图直接引用素材库，白模俯视舞台自动推导位置与关系。视频节点可按 ID 引用人物/白模，Worker 自动注入 prompt 与参考图；**AI 助手独有「分镜成片」**，可将分镜内容直接转化为分镜表 + 逐镜头视频 → 剪辑 → 输出工作流。详见下文与 [前期设定文档](docs/preproduction.md)。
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

## 分镜、人物与白模（v1.11.0）

分镜表、人物定义、白模设计不是孤立的文档，而是直接参与视频生成的前期设定：分镜约束镜头顺序、时长与画面内容，人物定义固定身份、外貌与关系，白模站位约束画面左右、前后、朝向与距离。完成设定后，可在视频节点的「人物与白模」区直接引用，或交给 AI 助手把分镜内容转化为完整工作流。

![分镜表编辑](docs/storyboard-editor.png)

### 分镜表：Markdown 自动识别、导入导出与逐镜编辑

- `/storyboards` 列表 → `/storyboards/[id]` 编辑页；侧边栏与 Studio 顶栏均可进入。
- **Markdown 自动识别**：带表头的分镜表格（中英文表头别名、时长格式、`<br>`、转义管道、汇总表忽略），以及「## 第一场 / ### 镜头 01：标题」+ `景别：… / 画面：…` 字段块、无 `#` 字段块、纯编号 H2 标题回退。无法识别时给出 warning，不编造镜头。
- **导入 / 导出**：支持 `.md` / `.markdown` / `.json` / `.txt`；先“识别预览”再创建，导入始终新建、不覆盖已有分镜；可导出 Markdown 分镜表或携带人物/白模快照的 `.novaflow-storyboard.json`，JSON 再导入自动匹配/创建并按 `sourceId` 重映射。单次最多 80 镜。
- **逐镜编辑**：镜号、场次、标题、景别、运镜、机位、时长、画面、台词、旁白、人物、白模、道具、音效、转场、提示词与备注；新增、复制、上移/下移、删除；1.3 秒自动保存、版本冲突提示；按分镜自动补全提示词，并实时预览最终注入的完整提示词。
- 人物/白模按姓名或别名匹配；未匹配名称保留在镜头中并给出 warning，可在编辑器补绑。每个分镜表可关联一个工作流。

### 人物定义：从素材库引用人物参考图

![人物定义](docs/character-definitions.png)

- `/characters`：姓名、别名、角色定位、身份/背景、外貌与服装特征、性格/表演气质、模型提示词、标识色与备注。
- **参考图直接引用素材库图片**（最多 8 张，可设主参考图），不复制文件、不新增资产类型；素材仍由资产库统一管理。
- **人物关系**：选择另一位人物 + 关系类型（搭档/朋友/恋人/亲属/对手/主从/同事/导师等）+ 说明；关系随人物定义一起进入生成提示词。
- 删除人物会同步清理其他人物关系、白模站位与分镜引用，不影响素材文件。

### 白模设计：俯视站位 + 机位 + 空间关系

![白模设计器](docs/white-model-designer.png)

- `/white-models`：在俯视舞台上从人物定义添加角色，直接拖动人物与相机，或输入数值调整位置、朝向（0° = 画面上方，顺时针）、姿态与注释；支持景别、机位角度、FOV、取景方向、道具与最多 12 位人物。
- 按 Y 自动划分后景/中景/前景，自动推导画面左/中/右、朝向文字、米制坐标、两两相对位置与距离（例如「林夏 位于左侧，与周屿 左侧、略靠前，相距约 6.1m」）；弹窗内实时预览注入 prompt。
- 可从素材库引用最多 6 张白模参考图（可设主参考图），填写场景/构图与白模风格提示词；删除白模自动解除分镜引用。

### 视频生成如何引用人物与白模

视频节点新增可选 `config` 字段（旧节点缺省等价于未启用，**不新增节点类型或端口**）：

```json
{
  "characterIds": ["人物 UUID"],
  "whiteModelId": "白模 UUID",
  "referenceSource": "auto"
}
```

- 正常模式检查器的「人物与白模」区位于视频字段最上方，面板保持 **400×720**：多选人物，选择白模（自动并入其站位上的角色），选择参考图策略。
- Worker 调用视频模型前追加 prompt 块：人物身份/外貌/服装/性格、人物关系、白模机位/景别/FOV、人物站位（左/中/右 × 前景/中景/后景、坐标、朝向、姿态）与相对位置/距离。没有选中人物/白模的历史节点保持原行为。
- **参考图策略**（模型仍只接收一张图）：`auto`（已连线图片 → 白模主参考图 → 第一位人物主参考图，保留已连线首帧优先）、`connected`（仅连线图）、`whiteModel`、`character`、`none`（仅提示词）。可选参考素材缺失时自动降级，不中断生成。
- 白模站位上的人物会连同其人物定义一起注入；人物图/白模图仍可像以前一样作为普通图片输入连线。当前不支持多参考图拼接，`imageGen` 节点尚未接入人物/白模选择。

### AI 助手：分镜成片（AI 助手独有）

![AI 助手 · 分镜成片](docs/ai-storyboard-mode.png)

| 能力 | 分镜表 / 人物 / 白模页面（手动） | AI 助手 |
| --- | --- | --- |
| Markdown 识别、导入导出、编辑分镜 | 支持 | 先读取同一解析器的结果 |
| 人物定义、关系、白模站位 | 支持 | 读取当前人物/白模目录，可写入视频节点引用 |
| 分镜内容 → 分镜表 + 工作流 | **不提供** | **独有**「分镜成片」或分镜编辑器的「AI 助手转成片」 |

1. **入口**：在分镜编辑器点击「AI 助手转成片」（自动保存并打开 Studio 的 AI 面板，锁定「分镜成片」模式并载入该分镜表）；或在 Studio 的 AI 面板切到「分镜成片」，选择已有分镜表或粘贴 Markdown。
2. **AI 补全**：先由确定性解析器识别镜头，再由 AI 为每个镜头生成视频提示词（保留镜号、顺序、人物与左右/前后/朝向关系，不把台词写成字幕）；**未配置 LLM 或 AI 失败时自动回退到本地提示词模板**，仍生成分镜表提案与可执行工作流。
3. **生成工作流**：为每个镜头创建一个视频节点，汇总到一个显式 `sourceIndex` 的剪辑节点，再接到输出节点（`N+2` 节点 / `N+1` 边）；自动选用可用视频模型，没有则保留占位节点并 warning；最终提示词回填到镜头和节点。
4. **同步落库**：消息顶部显示「AI 分镜表提案」；点击「应用方案 + 分镜表」时服务端先创建/更新分镜表（已有分镜来源会更新并关联当前工作流），再应用工作流；同轮多方案共享一份分镜表，重复/切换应用不会重复建表。应用后显示「打开分镜表」。
5. 普通「工作流方案」模式也会读取当前人物定义与白模目录，可在生成的视频节点里设置 `characterIds` / `whiteModelId` / `referenceSource`。分镜成片不会自动运行工作流，仍需点击「运行」。

服务端同样执行边界：`/api/storyboards`、`/api/characters`、`/api/white-models` 的写入接口只接受各自字段，不接受 `graph`；只有 `/api/workflows/[id]/agent/storyboard` 与 AI 方案应用链路可以执行分镜 → 分镜表 + 工作流转换。完整数据结构、API、Markdown 识别规则、Worker 注入与验证数据见 [分镜表、人物定义与白模设计](docs/preproduction.md)。

## 技术栈

- Next.js 16 / React 19 / TypeScript
- Tailwind CSS 4
- React Flow (`@xyflow/react`)
- PostgreSQL 16
- 独立 Node Worker + pg 队列
- LangChain + 多家 LLM Provider（AI 助手）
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

## macOS 桌面版

[下载最新 macOS 版本](https://github.com/jxy162/novaflow-studio/releases/latest)，提供 x64 与 arm64 两种 `.dmg`（`NovaFlow-Studio-<version>-x64.dmg` / `-arm64.dmg`）。

- 与 Windows 版共用同一套桌面运行时、界面与内置 Worker（PostgreSQL、ffmpeg/ffprobe）；单机单用户，无需 Docker。
- 当前产物为 ad-hoc 签名、未公证；首次打开需在「系统设置 → 隐私与安全性」中放行。
- `v1.11.0`：x64 DMG 约 318 MB、arm64 DMG 约 287 MB；macOS 构建、Mach-O 验签/架构检查与资产哈希见 [macOS DMG 构建与发布 handoff](docs/macos-dmg-build-handoff.md)。

## 快速开始

环境要求：Docker Desktop 或 Docker Engine + Compose、Node.js 22+、pnpm 10+。

```bash
pnpm install
pnpm run setup
docker compose up -d --build
```

`pnpm run setup` 会生成 `.env`，创建随机数据库密码、会话密钥、视频密钥加密密钥和管理员密码，并只在终端打印一次登录凭据。

打开 `http://localhost:3000`，使用管理员用户名 `admin`（或 `ADMIN_EMAIL`）和生成的密码登录。注册页支持用户名 + 密码创建普通用户。

已有实例升级到 v1.11.0：执行 `docker compose up -d --build`；启动时会自动应用 `0006_storyboards_characters.sql`（新增分镜表、人物定义与白模设计表），现有工作流、运行记录和资产不受影响。无需手动清库或重建数据卷。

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
- **视频生成**：选择模型服务、模型 ID、时长、画幅、分辨率、seed，并可附加生成阶段运镜提示；在「人物与白模」区引用人物定义、白模设计与参考图策略（`characterIds` / `whiteModelId` / `referenceSource`），Worker 会自动注入人物设定、关系与站位提示。
- **视频剪辑**：进入独立全屏剪辑工作台，实时预览、拆分/复制/删除/重排片段，逐片段设置入点、出点、速度、音量、静音与转场，并配置画布、音轨、背景音乐与编码导出参数。
- **运镜设计**：3D 预演台、机位关键帧、目标点、轨迹、FOV 与预设镜头运动。
- **视频拼接**：手动配置画布、适配、转场、音轨、编码与音频参数，保留或混合原声并叠加背景音乐。
- **视频抽帧**：按时间点输出 JPG。
- **输出**：确定工作流最终产出并登记资产。

> 分镜表、人物定义、白模设计是独立的前期设定资源，不增加节点类型或端口；通过视频节点引用参与生成。详见 [分镜表、人物定义与白模设计](docs/preproduction.md)。

## 架构

```text
Browser
  │
  ├── Next.js Web ─────── PostgreSQL
  │       │                  │
  │       ├── assets volume  ├── workflows / runs / events / assets
  │       │                  ├── storyboards / characters / white_models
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

v1.11.0 的 Web 端负责分镜解析/导入导出、人物与白模编辑、AI 助手（含分镜成片）；Worker 在调用视频模型前加载所选人物定义与白模站位，编译提示词并按 `referenceSource` 选择唯一参考图。AI 方案额外保存经过校验的 `storyboard` 提案，应用时同步落库。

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
node scripts/smoke-desktop-runtime.mjs desktop/runtime
```

v1.11.0：**28 个测试文件 / 315 个测试**通过；Windows NSIS 安装包、macOS x64 / arm64 DMG 均已构建验证；打包版完成分镜导入、AI 分镜成片、自动保存与检查器 E2E。详见 [v1.11.0 发布说明](docs/release-notes-v1.11.0.md) 与 [发布 handoff](docs/macos-dmg-build-handoff.md)。

## 生产部署建议

- 使用 Caddy、Nginx 或 Traefik 终止 TLS，并设置正确的 `PUBLIC_APP_URL`。
- 为 `/data` 使用独立磁盘或对象存储挂载；定期备份 PostgreSQL 与媒体目录。
- 单实例默认支持多 Worker 并发，依靠 PostgreSQL `FOR UPDATE SKIP LOCKED` 安全抢占任务。
- 不要把 `.env`、数据库备份或媒体目录提交到 Git。
- 如需对象存储或 OIDC/企业 SSO，可在现有 `users`、`assets` 和会话层上继续扩展。

详见 [部署文档](docs/deployment.md) 与 [安全说明](SECURITY.md)。

## 文档导航

- [分镜表、人物定义与白模设计](docs/preproduction.md) — v1.11.0 前期设定、AI 分镜成片、Worker 注入与验证
- [全屏剪辑工作台](docs/video-workbench.md) — 剪辑时间线、显式 `sourceIndex`、音轨与导出
- [编辑体验：检查器、拖拽、运镜与批量节点](docs/editor-ux.md)
- [工作流分享与导入](docs/workflow-sharing.md)
- [Agent 能力：本地 MCP 与 Web AI 助手](docs/agent.md)
- [模型接入与 Provider Profiles](docs/providers.md)
- [架构](docs/architecture.md) · [部署](docs/deployment.md) · [桌面版](docs/desktop.md)
- [v1.11.0 发布说明](docs/release-notes-v1.11.0.md) · [macOS DMG 构建与发布 handoff](docs/macos-dmg-build-handoff.md)

## License

MIT
