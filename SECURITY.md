# Security Policy

## 报告漏洞

请不要在公开 Issue 中披露可利用细节。通过仓库维护者的 GitHub 私密渠道报告。

## 部署安全基线

- 使用 HTTPS，并把 `PUBLIC_APP_URL` 设置为真实 HTTPS 域名。
- 使用 `pnpm run setup` 生成随机密钥，不要复用示例值。
- 不提交 `.env`、`data/` 或数据库备份。
- 将媒体卷权限限制在可信主机。
- 定期更新基础镜像与依赖。
- 自定义 Provider 默认禁止私网出站；仅在明确需要时开启 `ALLOW_PRIVATE_EGRESS`。
- 建议在反向代理层增加登录速率限制、IP 白名单或企业 SSO。

## 多用户隔离

- 普通用户的工作流、运行、资产与文件路由均按 `created_by` / `owner_id` 校验。
- 模型服务凭据仅管理员可配置，普通用户只能在工作流节点中选择。
- 管理员后台和用户管理 API 使用独立角色校验。
- 停用账号后，其既有 JWT 会话会在下一次请求时失效。
- Token 配额在创建运行任务前检查，避免已超限账号继续生成。

## 数据敏感度

Provider API Key 使用 AES-256-GCM 加密，但 `APP_ENCRYPTION_KEY` 与数据库同机保存。高安全场景应使用 KMS/Secret Manager 管理加密密钥。
