# 部署

## Docker Compose

```bash
pnpm run setup
docker compose up -d --build
docker compose ps
```

首次启动顺序：

1. `db` 通过健康检查；
2. `migrate` 执行 SQL、创建管理员账号后退出；
3. `web` 与 `worker` 启动。

查看日志：

```bash
docker compose logs -f web worker
```

## 反向代理

建议使用 Caddy：

```caddyfile
video.example.com {
  encode zstd gzip
  reverse_proxy 127.0.0.1:3000
}
```

或 Nginx：

```nginx
server {
  listen 443 ssl http2;
  server_name video.example.com;

  client_max_body_size 80m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;
    proxy_read_timeout 900s;
  }
}
```

`proxy_buffering off` 对 SSE 运行日志比较重要。

更新 `.env`：

```env
PUBLIC_APP_URL=https://video.example.com
```

然后：

```bash
docker compose up -d --force-recreate web worker
```

## 账号策略

```env
ALLOW_REGISTRATION=true
DEFAULT_TOKEN_LIMIT=0
ADMIN_USERNAME=admin
```

- `ALLOW_REGISTRATION=false` 会关闭公开注册，只允许管理员在后台创建账号。
- `DEFAULT_TOKEN_LIMIT` 是注册用户的初始 Token 配额，`0` 表示不限。
- 修改管理员密码或用户名后重启 `migrate`/`web` 服务，迁移脚本会同步管理员账号。
- 用户被停用后，其现有会话会在下一次请求时失效。

## 备份

数据库：

```bash
docker compose exec -T db pg_dump -U novaflow novaflow > novaflow.sql
```

媒体卷：

```bash
docker run --rm -v novaflow_media-data:/data -v "$PWD/backups:/backup" alpine \
  tar -czf /backup/media.tar.gz -C /data .
```

恢复时先停 `web worker`，恢复数据库与媒体卷，再启动服务。

## 自定义存储目录

管理员可以在 `/settings/storage` 设置媒体根目录、工作流 JSON 快照目录和生成媒体目录。Docker 部署时，这些绝对路径必须同时挂载到 `web` 与 `worker` 容器，否则两个进程会写入不同位置。

示例：

```yaml
services:
  web:
    volumes:
      - /srv/novaflow/media:/data
      - /srv/novaflow/workflows:/workflows
      - /srv/novaflow/renders:/renders
  worker:
    volumes:
      - /srv/novaflow/media:/data
      - /srv/novaflow/workflows:/workflows
      - /srv/novaflow/renders:/renders
```

然后在存储设置中填写 `/workflows` 与 `/renders`。

## 资源建议

- 2 CPU / 2 GB RAM 可运行 Web + Worker + PostgreSQL。
- 视频拼接和抽帧会增加 CPU 消耗，建议为 Worker 设置容器资源限制。
- 模型生成本身在外部 API 完成，本机主要消耗下载带宽和磁盘。
- `MAX_DOWNLOAD_MB` 默认 500 MB，可按模型输出调整。

## 升级

```bash
git pull
docker compose build
docker compose up -d
```

迁移脚本是幂等的，会在启动时自动执行。升级前先做数据库备份。

## 健康检查

- Web：`GET /api/health`
- Worker：容器内部 `/tmp/novaflow-worker.heartbeat` 每 10 秒更新
- PostgreSQL：`pg_isready`

## 关闭

```bash
docker compose down
```

保留数据卷。若需要彻底删除数据：

```bash
docker compose down -v
```

该命令会删除数据库和媒体文件，请谨慎使用。
