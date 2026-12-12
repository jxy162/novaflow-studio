# Contributing

1. Fork 并创建功能分支。
2. 安装依赖：`pnpm install`
3. 修改后运行：

```bash
pnpm typecheck
pnpm test
pnpm build
```

4. 提交 PR，说明变更、验证方式与任何数据库/API 兼容性影响。

## 代码约定

- 服务端输入使用 Zod 验证。
- 所有 SQL 使用参数化查询。
- Provider 适配器只负责创建任务、轮询和返回 URL，不直接写数据库。
- 工作流执行逻辑放在 `worker/engine.ts`，保持 Web 与 Worker 边界清晰。
- 新增节点类型时同步更新 `NODE_TYPES`、`NODE_DEFINITIONS`、UI 图标与 Inspector。
