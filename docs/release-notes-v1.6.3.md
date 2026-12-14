# NovaFlow Studio v1.6.3

## 模型配置

- 新增通用 Provider 协议引擎，不再只针对阿里云 Token Plan。
- 支持自动识别 `aliyun-dashscope`、`openai-compatible`、`volcengine-ark`、`zhipu`、`minimax`、`siliconflow` 和通用 HTTP。
- 图片与视频端点分离配置，并支持模型级覆盖。
- 新增旧配置自动迁移：会清理 `api.example.com`、重复 `/v1/v1/`、错误 `data.task_id` / `data.status` 等历史字段。
- 修正阿里云 Token Plan 的图片、视频、任务轮询和结果解析端点。
- 模型能力按关键词自动识别，文本、音频、图片、视频模型不再全部标记为 `both`。

## 节点配置

- 所有节点 Inspector 增加“全部节点配置（JSON）”编辑器。
- 支持直接配置 `endpointOverride`、`requestBodyOverride`、`extra` 以及视频剪辑/拼接的全部参数。
- 增加“系统补齐”，只补充缺失字段，不覆盖用户手动配置。

## 验证

- 使用真实 Token Plan 账号验证 `wan2.7-image` 成功生成图片。
- 验证 `wan3.0-video` 请求体与异步任务轮询路径。
- Docker web / worker / db 健康检查通过。
- Windows 安装包与安装测试见发布附件。
