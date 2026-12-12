# NovaFlow Studio

轻量、自托管的节点式 AI 视频生成工作台。把 Prompt、参考图、视频模型、拼接、抽帧和输出组织成可复用 DAG，在浏览器里完成从创意到成片的整个流程。

> 设计参考了 ReUI 的现代组件质感与 LibTV 的创作工作台信息架构，但代码、交互和执行引擎均为独立实现。
![NovaFlow Studio 工作流编辑器](docs/studio.png)

<p align="center"><a href="docs/dashboard.png">项目概览</a> · <a href="docs/assets.png">资产库</a> · <a href="docs/login.png">登录页</a></p>

## 核心能力

- **可视化节点编辑器**：基于 React Flow，支持拖拽、连线、多选、撤销/重做、自动布局、JSON 导出与自动保存。
- **真实异步执行**：PostgreSQL 持久队列 + 独立 Worker，支持并发、进度、实时日志、取消、崩溃恢复。
- **多模型适配器**：内置 fal.ai、Replicate、Runway，并提供通用 HTTP 创建任务/轮询状态适配器。
- **自定义 API**：通过 JSON 模板定义创建请求、状态路径、成功/失败值、结果路径和占位符，无需改代码。
- **媒体处理**：ffmpeg 视频拼接、抽帧、缩略图；支持视频 Range 播放。
- **生产基础设施**：AES-256-GCM 密钥加密、HttpOnly 会话、Docker Compose、健康检查、持久卷、CI。
- **完整资产管理**：上传、浏览、预览、下载、删除参考图与生成结果。

## 技术栈

- Next.js 16 / React 19 / TypeScript
- Tailwind CSS 4
- React Flow (`@xyflow/react`)
- PostgreSQL 16
- 独立 Node Worker + pg 队列
- ffmpeg / ffprobe
- Docker Compose

## 快速开始

环境要求：Docker Desktop 或 Docker Engine + Compose、Node.js 22+、pnpm 10+。

```bash
pnpm install
pnpm run setup
docker compose up -d --build
```

`pnpm run setup` 会生成 `.env`，创建随机数据库密码、会话密钥、视频密钥加密密钥和管理员密码，并只在终端打印一次登录凭据。

打开 `http://localhost:3000`，使用生成的管理员账号登录。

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

## 连接模型

进入「模型服务」页面，添加以下任一类型：

| 类型 | 说明 | 默认 API |
| --- | --- | --- |
| fal.ai | Queue API，适配 Kling、Veo、Hailuo 等模型 | `https://queue.fal.run` |
| Replicate | 官方模型、社区模型和 deployment | `https://api.replicate.com/v1` |
| Runway | Gen 系列文生视频 / 图生视频 | `https://api.dev.runwayml.com` |
| 自定义 HTTP | 任意“创建任务 → 轮询状态 → 获取结果”REST API | 由配置决定 |

节点中的“模型 ID”由服务商决定，例如 fal 的 `fal-ai/...`、Replicate 的 `owner/name`。不同服务的字段差异可在高级 JSON 中用 `fieldMap` 和 `params` 覆盖。

详细协议见 [模型接入文档](docs/providers.md)。

## 节点类型

- **文本提示**：可引用运行输入变量，如 `{{input.style}}`。
- **图片输入**：本地资产或公网 URL。
- **视频生成**：选择模型服务、模型 ID、时长、画幅、分辨率、seed 等。
- **视频拼接**：ffmpeg 统一尺寸与帧率后顺序拼接。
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
- 如需多租户、对象存储或 OIDC 登录，可在现有 `users`/`assets` 抽象上扩展。

详见 [部署文档](docs/deployment.md) 与 [安全说明](SECURITY.md)。

## License

MIT


