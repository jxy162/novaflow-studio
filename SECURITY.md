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

## 数据敏感度

Provider API Key 使用 AES-256-GCM 加密，但 `APP_ENCRYPTION_KEY` 与数据库同机保存。高安全场景应使用 KMS/Secret Manager 管理加密密钥。
