# NovaFlow Studio v1.6.2

## 修复

- 修复自定义 HTTP Provider 仍使用 `api.example.com` 占位地址导致 `Could not resolve provider host` 的问题。
- Provider 表单新增自定义 HTTP 专用字段：
  - 创建任务 URL
  - 状态查询 URL
  - 结果 URL
  - 创建/状态方法
  - 任务 ID、状态、结果路径
  - 认证 Header 与前缀
  - 轮询间隔与超时
  - 成功/失败状态
- 支持从 Base URL 一键生成默认端点。
- 保存 Provider 时自动将占位端点替换为 Base URL 派生端点。
- 仍保留 `api.example.com` 或缺少创建任务 URL 时，服务端返回清晰错误，不再在任务执行阶段才出现 DNS 解析失败。

## 验证

- 新增 Provider 配置单元测试。
- Docker Provider 创建、PATCH、占位地址拒绝测试。
- 完整 Windows 安装、启动、Worker、sharp、API 上传和自动更新检查。