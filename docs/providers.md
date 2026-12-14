# 模型接入

NovaFlow 把不同视频服务的调用统一成：

1. 创建生成任务；
2. 轮询任务状态；
3. 从响应中提取视频 URL；
4. 下载到媒体卷并生成缩略图；
5. 登记 `assets` 记录。

API Key 使用 AES-256-GCM 加密后保存。运行 Worker 时才会解密。

## Provider Profiles

模型配置参考 CC Switch 的思路，将「协议预设」和「账号档案」分开：

1. **预设模板**决定 Provider 类型、Base URL、字段映射与推荐模型目录；
2. **配置档案**保存独立 API Key、备注、默认模型与可编辑模型列表；
3. **默认配置**用于新视频节点自动填充，不影响已有工作流明确选择的 Provider；
4. 同一预设可以复制成多份档案，用于生产/测试账号或不同地区端点；
5. 档案支持排序与分类，默认配置全局唯一。

模型目录中的每一项包含模型 ID、显示名称、生成模式、默认时长、画幅和分辨率。节点侧优先显示模型名称，同时仍然允许手动输入模型 ID。

### 拉取模型列表

配置表单中的「拉取模型列表」会使用当前 API Key 请求服务商的模型目录：

- Replicate：默认读取 `/v1/models?limit=100`
- fal：默认读取 fal Models API
- Runway：默认读取 `/v1/models`
- 自定义 HTTP：必须填写「模型列表 API」，或使用 `modelsUrl` 高级配置

解析结果会先进入预览面板，可搜索、全选并只导入需要的模型。常见响应格式 `data[]`、`models[]`、`results[]`、`items[]` 都会自动识别。

自定义服务可配置：

```json
{
  "modelsUrl": "https://api.example.com/v1/models",
  "modelsPath": "data.items",
  "modelIdField": "model_id",
  "modelNameField": "display_name",
  "modelFilter": "kling|veo",
  "modelsAuthType": "header",
  "modelsAuthHeader": "X-API-Key",
  "modelsHeaders": {
    "X-Client": "novaflow"
  }
}
```

`modelsPath` 指向响应中的数组；`modelIdField` 与 `modelNameField` 支持点号路径。`modelFilter` 是可选正则表达式。模型列表地址支持 `{{apiKey}}` 占位符。

## 图片生成

图片生成节点与视频生成节点共用 Provider 适配器。模型目录中的 `mode` 决定模型出现在视频节点还是图片节点中：

- `text-to-image`：文生图片
- `image-to-image`：图生图片
- `image-both`：文生 / 图生图片
- `both` / `text-to-video` / `image-to-video`：视频模型

fal 和 Replicate 的图片结果会从常见输出字段中自动识别。Runway 当前仅支持视频生成；图片模型可通过自定义 HTTP Provider 接入。

## fal.ai

- 类型：`fal`
- 默认 Base URL：`https://queue.fal.run`
- 认证：`Authorization: Key <apiKey>`
- 模型 ID：节点中的 `model`，例如 `fal-ai/kling-video/...`

默认发送字段：

```json
{
  "prompt": "...",
  "image_url": "...",
  "duration": 5,
  "aspect_ratio": "16:9",
  "resolution": "720p",
  "negative_prompt": "...",
  "seed": 42
}
```

可通过高级配置覆盖字段映射和附加参数：

```json
{
  "defaultModel": "fal-ai/...",
  "pollIntervalSeconds": 3,
  "timeoutSeconds": 1800,
  "resultUrlPath": "video.url",
  "fieldMap": {
    "prompt": "prompt",
    "image": "image_url",
    "duration": "duration",
    "aspectRatio": "aspect_ratio",
    "resolution": "resolution",
    "negativePrompt": "negative_prompt",
    "seed": "seed"
  },
  "params": {
    "cfg_scale": 0.5
  }
}
```

## Replicate

- 类型：`replicate`
- 默认 Base URL：`https://api.replicate.com/v1`
- 认证：`Authorization: Bearer <apiKey>`
- 普通模型：`POST /models/{owner}/{name}/predictions`
- 固定版本：配置 `config.version` 后调用 `POST /predictions`
- Deployment：配置 `config.deployment`（格式 `owner/name`）

示例：

```json
{
  "defaultModel": "kwaivgi/kling-v2.5-turbo-pro",
  "pollIntervalSeconds": 3,
  "timeoutSeconds": 1800,
  "fieldMap": {
    "prompt": "prompt",
    "image": "start_image",
    "duration": "duration",
    "aspectRatio": "aspect_ratio",
    "negativePrompt": "negative_prompt"
  },
  "params": {}
}
```

如果模型输出字段不是常见 URL，可设置 `resultUrlPath`。

## Runway

- 类型：`runway`
- 默认 Base URL：`https://api.dev.runwayml.com`
- 认证：`Authorization: Bearer <apiKey>`
- 图生视频：`POST /v1/image_to_video`
- 文生视频：`POST /v1/text_to_video`
- 轮询：`GET /v1/tasks/{id}`

```json
{
  "defaultModel": "gen4.5",
  "apiVersion": "2024-11-06",
  "pollIntervalSeconds": 4,
  "timeoutSeconds": 1800,
  "ratioMap": {
    "1280:720": "1280:720"
  }
}
```

服务商可能调整模型 ID 和参数，请以对应账号的最新官方文档为准。

## 自定义 HTTP 服务

自定义适配器完全由 JSON 配置驱动。

```json
{
  "createUrl": "https://api.example.com/v1/video/generations",
  "createMethod": "POST",
  "headers": {
    "X-API-Key": "{{apiKey}}"
  },
  "authType": "none",
  "createBody": {
    "model": "{{model}}",
    "prompt": "{{prompt}}",
    "image_url": "{{imageUrl}}",
    "duration": "{{duration}}",
    "aspect_ratio": "{{aspectRatio}}",
    "seed": "{{seed}}"
  },
  "idPath": "data.task_id",
  "statusUrl": "https://api.example.com/v1/video/generations/{{id}}",
  "statusMethod": "GET",
  "statusPath": "data.status",
  "successValues": ["succeeded", "completed"],
  "failureValues": ["failed", "error", "cancelled"],
  "resultUrlPath": "data.output.video_url",
  "resultUrl": "https://api.example.com/v1/video/generations/{{id}}/result",
  "pollIntervalSeconds": 3,
  "timeoutSeconds": 1800
}
```

### 占位符

| 占位符 | 值 |
| --- | --- |
| `{{apiKey}}` | 已保存的 API Key |
| `{{model}}` | 节点中的模型 ID |
| `{{prompt}}` | 提示词 |
| `{{negativePrompt}}` | 负面提示词 |
| `{{imageUrl}}` | 带过期签名的公网图片 URL |
| `{{duration}}` | 时长（数字） |
| `{{aspectRatio}}` | 画幅，例如 `16:9` |
| `{{resolution}}` | 分辨率 |
| `{{seed}}` | 随机种子 |
| `{{count}}` | 生成数量 |
| `{{id}}` | 创建任务响应中的任务 ID |

字符串完全等于占位符时会保留原始类型；嵌入其他文本时会转成字符串。

### 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `createUrl` | 是 | 创建任务地址，可包含占位符 |
| `createMethod` | 否 | 默认 `POST` |
| `createBody` | 否 | JSON 请求体模板 |
| `headers` | 否 | 请求头模板 |
| `authType` | 否 | `bearer`、`header`、`none`；默认 `bearer` |
| `authHeader` | 否 | `authType=header` 时的头名称 |
| `authPrefix` | 否 | header value 前缀 |
| `idPath` | 否 | 默认 `id` |
| `statusUrl` | 否 | 状态地址，通常包含 `{{id}}` |
| `statusPath` | 否 | 默认 `status` |
| `successValues` | 否 | 成功状态数组，不区分大小写 |
| `failureValues` | 否 | 失败状态数组，不区分大小写 |
| `resultUrl` | 否 | 状态成功后再次请求的结果地址 |
| `resultUrlPath` | 否 | 从创建响应、状态响应或结果响应中提取 URL 的路径 |
| `pollIntervalSeconds` | 否 | 默认 3 秒 |
| `timeoutSeconds` | 否 | 默认 1800 秒 |

路径支持点号与数组下标：`data.outputs[0].video.url`。

### 同步返回 URL

如果创建接口直接返回视频 URL，可不配置 `statusUrl`：

```json
{
  "createUrl": "https://api.example.com/generate",
  "createBody": { "prompt": "{{prompt}}" },
  "resultUrlPath": "video.url"
}
```

## Token 统计

适配器会自动读取常见 Usage 路径：

- `usage.prompt_tokens` / `usage.input_tokens`
- `usage.completion_tokens` / `usage.output_tokens`
- `usage.total_tokens`
- `data.usage.*`、`metrics.*`、`token_usage.*`

模型 API 没有返回 Token 时，NovaFlow 会根据提示词和负面提示词进行透明估算，并在运行记录中标记 `estimated`。自定义 API 可以显式指定：

```json
{
  "usagePath": "data.usage",
  "promptTokensPath": "prompt_tokens",
  "completionTokensPath": "completion_tokens",
  "totalTokensPath": "total_tokens"
}
```

如果响应把 Usage 放在其他对象中，`usagePath` 会先定位该对象，再读取其中的 Token 子路径。

## 安全边界

- 默认阻止访问 localhost、内网 IP 和 `.local` 域名，防止 API 配置被用于 SSRF。
- 自托管内网模型可设置 `ALLOW_PRIVATE_EGRESS=true`。
- 单次下载受 `MAX_DOWNLOAD_MB` 限制。
- Provider 返回内容必须可被识别为视频，否则任务失败。

## 本地媒体输入（参考图 / 首帧）

生成节点中的本地资产默认使用工作台的受保护 URL。该 URL 只在本机或自托管域名下有效，云端模型无法访问 `127.0.0.1`。自定义 Provider 可在高级配置里设置 `mediaInput`，决定 Worker 发送给模型前如何处理本地素材：

```json
{
  "mediaInput": {
    "mode": "auto",
    "maxInlineMb": 20,
    "publicBaseUrl": "",
    "uploadPolicyUrl": ""
  }
}
```

| mode | 行为 |
| --- | --- |
| `auto` | `aliyun-dashscope` 协议自动把本地文件转成 `data:<mime>;base64,...`；其他协议若配置了 `publicBaseUrl` 则自动改写为公网 URL，否则给出明确错误。 |
| `base64` | 强制内联为 base64 data URL。适用于支持 data URL 的模型，例如 Token Plan 的 `wan3.0-video`。 |
| `public-url` | 把本地 URL 的 origin 替换成 `publicBaseUrl`，文件本身仍由 NovaFlow 提供。 |
| `dashscope-upload` | 通过 DashScope 临时存储上传，得到 `oss://` URL，并自动添加 `X-DashScope-OssResourceResolve: enable`。需配置支持该接口的服务商与 `uploadPolicyUrl`。 |
| `passthrough` | 原样发送，不处理。仅用于模型确实能访问本地 URL 的场景。 |

`maxInlineMb` 默认 20 MB。大图或长视频建议改用 `dashscope-upload` 或 `public-url`。

Token Plan 的 `token-plan.*` 网关目前没有暴露 `getPolicy` 接口，因此默认 `auto` 不会调用临时上传，而是对 `wan3.0-video` 使用 base64。实测 base64 data URL 可以直接完成图生视频，不需要公网地址。

所有字段都可以在「模型服务 → 编辑配置 → 媒体输入」中手动设置，也可以直接编辑高级 JSON。
