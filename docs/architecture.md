# 架构设计

## 总览

NovaFlow 采用单仓双进程结构：

- `web`：Next.js 提供页面与 REST API。
- `worker`：独立 Node 进程消费 PostgreSQL 任务队列，调用外部模型并处理媒体。
- `db`：PostgreSQL 保存工作流、运行记录、事件、资产元数据和队列状态。
- `media-data`：共享持久卷，保存上传文件、生成视频与缩略图。

```text
Next.js Web ── SQL ── PostgreSQL ── SQL ── Worker
     │                    │                 │
     │                    └── SKIP LOCKED ──┤
     │                                      ├── Provider APIs
     └──────── media volume ────────────────┴── ffmpeg/ffprobe
```

Web 与 Worker 使用同一镜像，不同 command。

## 数据模型

### users

支持多用户。密码使用 bcrypt，12 rounds。

- `username`: 唯一登录名；
- `email`: 可选；
- `role`: `admin | user`；
- `is_active`: 停用后已有会话立即失效；
- `token_limit`: 0 表示不限量；
- `last_login_at`: 最近登录时间。

### providers

- `kind`: `fal | replicate | runway | custom`
- `config`: 非敏感配置，如预设 ID、模型目录、字段映射、轮询参数
- `secret_ciphertext`: AES-256-GCM 加密后的 API Key
- `is_default`: 全局唯一的默认 Provider Profile
- `category` / `notes` / `sort_index`: 分类、备注和手动排序

Provider Profile 参考 CC Switch：预设模板负责协议与端点，配置档案负责凭据和模型目录。复制档案不会暴露明文密钥，节点侧通过默认档案或显式选择决定运行使用哪一份配置。

### workflows

工作流以 JSONB 保存：

```json
{
  "nodes": [{ "id": "video-1", "type": "video", "position": {}, "data": { "label": "", "config": {} } }],
  "edges": [{ "id": "e1", "source": "prompt-1", "target": "video-1", "targetHandle": "prompt" }]
}
```

`version` 用于乐观锁，避免两个浏览器窗口互相覆盖。

### runs

任务状态：`queued → running → succeeded | failed | cancelled`。每条任务通过 `created_by` 归属用户，并记录 `prompt_tokens`、`completion_tokens`、`total_tokens` 与 `token_source`。

Worker 使用以下事务抢占任务：

```sql
SELECT id FROM runs
WHERE status = 'queued' AND cancel_requested = false
ORDER BY created_at
FOR UPDATE SKIP LOCKED
LIMIT 1;
```

### run_events

追加式日志，用于 UI 的 SSE 实时日志和故障排查。

### assets

媒体元数据与存储相对路径。通过 `owner_id` 归属用户；文件本身存放在共享卷，数据库只保存引用。受保护文件路由会校验会话与所有权，模型服务使用的是带 HMAC 和过期时间的公共签名 URL。

## 执行流程

1. 前端保存图并 `POST /api/workflows/:id/runs`。
2. 创建 `runs` 行，页面订阅 `/api/runs/:id/events`。
3. Worker 抢占任务，读取工作流图。
4. Zod 验证 DAG，检测重复节点、非法端口、自环和循环。
5. 从输出节点反向收集依赖，生成拓扑执行顺序。
6. 逐节点执行：
   - Prompt：变量替换；
   - Image：读取资产或校验远程 URL；
   - Video：调用 Provider 适配器，轮询、下载、探测、缩略图、登记资产；
   - Stitch：ffmpeg 统一尺寸和帧率后拼接；
   - Extract Frame：ffmpeg 按时间抽帧；
   - Output：汇总最终资产。
7. 更新 `runs.output`，写入成功事件。

## 并发与恢复

- `WORKER_CONCURRENCY` 控制每个 worker 容器内的并发执行槽。
- 每个槽循环抢占一个任务。
- 运行中的任务每 10 秒更新 `runs.heartbeat_at`。
- Worker 启动时会把心跳超过 10 分钟的 `running` 任务重新排队。
- Web 与 Worker 均可水平扩展，但媒体卷必须是共享存储。

## 安全设计

- 所有页面与 API 默认要求会话。
- 会话 JWT 使用 HttpOnly、SameSite=Lax Cookie。
- API Key 仅以 AES-256-GCM 密文落库。
- 公共媒体 URL 使用 HMAC 签名和 24 小时过期时间。
- 文件路径经过根目录约束，防止目录穿越。
- Provider 出站请求默认阻止私网主机，降低 SSRF 风险。
- 下载大小、上传大小以及任务排队数量均有上限。

## 为什么不用 Redis

本项目的目标之一是轻量部署。PostgreSQL 已具备事务、索引与 `SKIP LOCKED`，足以承担当前规模的多用户任务队列。这样可以少一个基础设施组件，并让运行记录与队列状态天然一致。

若未来需要优先级、延迟任务、死信队列或极高吞吐，可在 Provider/Worker 边界替换为 BullMQ + Redis，而不影响工作流图与 UI。
