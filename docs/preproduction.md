# 分镜表、人物定义与白模设计（v1.11.0）

v1.11.0 把「前期设定」纳入 NovaFlow Studio：分镜表可从 Markdown 自动识别、导入/导出和逐镜编辑；人物定义与白模设计从素材库引用图片，并在视频生成时自动注入人物外貌、关系与空间站位。AI 助手新增「分镜成片」模式，可将分镜内容直接转化为**分镜表 + 工作流**。

![分镜表编辑](storyboard-editor.png)

## 一、能力边界：手动能力与 AI 助手独有能力

| 能力 | 分镜表 / 人物 / 白模页面（手动） | Studio AI 助手 |
| --- | --- | --- |
| Markdown 识别、导入导出、编辑分镜 | 支持 | AI 助手会先读取同一解析器的结果 |
| 人物定义、关系、白模站位 | 支持 | 读取人物/白模目录，可写入视频节点引用 |
| 分镜内容 → 分镜表 + 工作流 | **不提供** | **独有**：AI 助手「分镜成片」或分镜编辑器的「AI 助手转成片」 |

服务端同样执行这条边界：`/api/storyboards`、`/api/characters`、`/api/white-models` 的写入接口只接受各自的字段，不接受 `graph`；分镜转工作流只有 `/api/workflows/[id]/agent/storyboard` 与 AI 方案应用链路。手动编辑工作流画布不受影响。

## 二、分镜表

### 入口与编辑

- `/storyboards`：列表、搜索、新建、导入 Markdown/JSON 预览、导出 MD/JSON、删除。
- `/storyboards/[id]`：表格与镜头详情并排/上下布局；数据改动后 1.3 秒自动保存（`PATCH` 带乐观锁 `version`，冲突显示刷新提示）；支持上移/下移、复制、删除、新增镜头。
- 每个镜头可编辑：镜号、场次、镜头标题、景别、运镜、机位/角度、时长、画面描述、台词、旁白、出场人物、白模设计、道具、音效/音乐、转场、AI 提示词、备注。
- 「按分镜自动补全」根据景别/运镜/画面/人物/白模生成基础提示词；下方「实际注入预览」显示将追加到视频模型 prompt 的完整人物设定、关系与白模站位块。
- 可关联一个当前用户可写的工作流；顶栏「AI 助手转成片」会先保存并打开 `/studio/{workflowId}?agent=storyboard&storyboardId=...`，自动进入 AI 助手的「分镜成片」模式并载入该分镜表。

### Markdown 自动识别规则

识别器是共享纯函数 `lib/storyboard-markdown.ts`（页面预览、导入复核、AI 转换共用），不依赖 LLM：

1. **Pipe 表格**（优先）：必须有表头分隔行，并至少识别出 `镜号`、`画面描述`，或 `时长 + 景别` 之一；`人物设定`、`白模设计` 等汇总表不会被误识别为分镜。支持中英文表头别名（镜号/镜头号/Shot、画面/内容/Action、时长/秒/Duration、人物/角色、白模/站位/Blocking、提示词/Prompt 等）。
2. **标题 + 字段块**：`## 第一场 …` 设置场次；`### 镜头 01：雨夜开场`、`### Shot 3 — 窗边` 开始镜头；下面的 `- 景别：远景`、`**画面**：…`、`台词：…`、`时长：5s` 等字段被读取。
3. **无 # 字段块**：`镜号：A-01`、`景别：…`、`画面：…`、`---` 分隔，也能识别。
4. **纯编号标题回退**：没有显式分镜标题时，`## 1. 开场` 这类 H2–H4 编号标题按镜头处理。
5. 支持脚注式 `<br>` 换行、`\|` 转义、`5s` / `5 秒` / `00:03.5` / `mm:ss` / 带小数点时长；自动生成缺失镜号；字段缺省时使用默认值；无结构时只返回 warning，不编造镜头。
6. 人物/白模按姓名或别名匹配当前工作区定义；未匹配名称保留在镜头中并给出 warning，可在编辑器补绑。
7. 单次最多识别并导入 80 个镜头；Markdown/JSON 内容上限约 1.5 MB。

### 导出格式

- **Markdown**：`# 标题`、简介、`## 分镜表` 表（与导入列对应，可往返）、`## 人物设定` 与 `## 白模设计` 摘要表。适合交付与继续编辑。
- **JSON 分镜包**（`*.novaflow-storyboard.json`）：`format: "novaflow.storyboard"`、`formatVersion: 1`，包含完整镜头、被引用的人物快照（含关系、素材 ID、`sourceId`）和白模快照（含站位布局、参考图 ID、`sourceId`）。再次导入会匹配同名人物/白模；未匹配时创建副本，并按 `sourceId` 把镜头引用映射到新 ID。缺失素材不会阻塞导入；人物资产/参考图仍以本机素材库可用项为准。
- 导入始终新建分镜表，不覆盖已有分镜；`JSON 再导入` 不会重复创建同名人物或白模。

### API 与数据

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET / POST` | `/api/storyboards` | 列出本人分镜表 / 新建（可带 `workflowId`） |
| `GET / PATCH / DELETE` | `/api/storyboards/[id]` | 详情 / 更新（支持 `version` 乐观锁）/ 删除 |
| `POST` | `/api/storyboards/parse` | 解析 Markdown/JSON 并返回预览（不落库） |
| `POST` | `/api/storyboards/import` | 导入并创建，返回 warning 与人物/白模新建数量 |
| `GET` | `/api/storyboards/[id]/export?format=md\|json` | 下载 Markdown 或 JSON 分镜包 |

数据库迁移 `db/0006_storyboards_characters.sql` 新增 `storyboards`：`shots jsonb`、`source_format`、`source_markdown`、`workflow_id`（工作流删除时 `SET NULL`）、`owner_id`、`version`、时间戳。`agent_solutions` 增加 `storyboard`、`storyboard_id`、`source_storyboard_id`。

## 三、人物定义

![人物定义](character-definitions.png)

- `/characters` 卡片列表 + 弹窗编辑器：姓名、别名、角色定位、身份/背景、外貌与服装特征、性格/表演气质、模型提示词（可自动拼装）、标识色、备注。
- **参考图直接引用素材库图片**：从现有图片资产中勾选最多 8 张，星标设为主参考图；不复制文件、不新增 `assets.kind`。`assetIds` + `coverAssetId` 存在人物记录中，`cover_asset_id` 外键在工作流/素材删除时 `SET NULL`。
- **人物关系**：选择另一位人物、关系类型（主角搭档/朋友/恋人/亲属/对手/主从/同事/导师/其他）与说明；关系随人物定义一起注入视频 prompt。
- **删除清理**：删除人物会移除其他人物指向 TA 的关系、白模站位中的该人物、分镜镜头 `characterIds` 中的引用；素材文件不会删除。
- API：`GET/POST /api/characters`、`GET/PATCH/DELETE /api/characters/[id]`。

## 四、白模设计

![白模设计器](white-model-designer.png)

- `/white-models` 列表 + 大尺寸设计弹窗；舞台为俯视百分比坐标（0–100），画面上方是后景、下方是靠近机位的前景。
- 从人物定义添加站位，拖动人物或相机图标；右侧可精调 X/Y、朝向（0° = 画面上方，顺时针）、姿态、注释；景深按 Y 自动划为后景/中景/前景，并显示空间关系摘要。
- 机位：景别、机位角度（平视/俯拍/仰拍/过肩/主观视角）、FOV（15–100°）、取景方向；白色 FOV 扇形随设置变化。
- 自动推导：画面左/中/右、景深、坐标（米）、朝向文字（朝左/右/左前…）、两两相对位置与距离（如「林夏 位于左侧，与周屿 左侧、略靠前，相距约 6.1m」）。
- 可从素材库引用最多 6 张白模参考图并设主参考图，填写场景/构图、白模风格提示词；弹窗底部实时预览实际注入人物/白模 prompt 块。
- API：`GET/POST /api/white-models`、`GET/PATCH/DELETE /api/white-models/[id]`。删除白模会解除分镜里的 `whiteModelId`（保留名称快照）。

## 五、视频生成节点与 Worker 注入

视频节点（`video`）新增 `config` 字段（旧节点缺省值等价于未启用）：

```json
{
  "characterIds": ["人物 UUID"],
  "whiteModelId": "白模 UUID",
  "referenceSource": "auto"
}
```

- Studio 正常模式检查器的「人物与白模」位于视频字段最上方：多选人物，选择白模（自动并入白模站位上的角色），选择参考图策略。面板保持 400×720，未新增节点类型、端口或 Graph 结构。
- Worker 在调用视频模型前读取定义并追加 prompt 块（在原有 prompt、相机后缀之后，只做一次模板渲染）：

```text
【人物设定（在整段视频中必须保持同一人物身份、外貌、服装与体型特征）】
- 「林夏」（主角）身份：独立摄影师；外貌/服装：…；性格/表演：…
【人物关系（互动、距离、目光与情绪须与关系一致）】
- 「林夏」 → 「周屿」：主角搭档：…
【白模站位与空间关系（白模设计「天台对峙」）】
- 场景/构图：…
- 机位：中景 · 平视；视场角 FOV 50°；俯视舞台 12m × 8m
- 人物站位（俯视摆位，画面下方为靠近机位的前景）：
  - 林夏：画面左侧 · 前景；坐标 (…m, …m)；朝向 90°（朝右）；姿态：站立
  - 周屿：画面右侧 · 中景；…
- 相对位置：林夏 位于左侧，与周屿 左侧、略靠前，相距约 …m
```

- **参考图策略**（模型仍只接收一张图）：
  - `auto`：已连线图片 → 白模主参考图 → 第一位人物主参考图；
  - `connected`：只用连线图片，保留原有首帧/图生视频语义；
  - `whiteModel` / `character`：显式使用白模/人物参考图；
  - `none`：不发送参考图，只注入人物/白模提示词。
  如果可选参考素材已删除或无权读取，生成自动退回无图/连线图，不中断任务。人物设定、关系、白模站位**始终**注入 prompt。
- 白模站位上的人物会被并入上下文，即使没有在节点里单独勾选；所有引用只取当前用户可访问的定义。
- 未选择人物/白模的历史节点：`loadCharacterGenerationContext` 返回空 prompt，Worker 行为与旧版一致；`referenceSource` 缺省仍以已连线图片为准。
- 人物图/白模图仍可像以前一样作为普通图片输入连线。对于只支持首帧的模型，建议用「自动/仅连线」或参考图策略 `connected`；白模主参考图更适合放在图生视频/参考图模型上。当前不做多参考图拼接，也不修改各 provider 现有单图请求格式。

## 六、AI 助手

### 工作流方案模式

- 系统提示词新增当前用户的人物定义与白模目录（ID、姓名、定位、外貌、关系、白模站位摘要）；助手在规划视频节点时可填写 `characterIds`、`whiteModelId`、`referenceSource`，禁止编造 ID。
- 推荐快捷提示：「把人物定义与白模站位加入当前视频生成节点」。
- 只读工具白名单、MCP 工具列表和既有 2–3 方案流程保持不变。

### 分镜成片模式（AI 助手独有）

![AI 助手 · 分镜成片](ai-storyboard-mode.png)

1. 入口：分镜编辑器顶栏「AI 助手转成片」（自动保存并打开 Studio 的 AI 面板，模式锁定为「分镜成片」，载入该分镜表）；或在 Studio 的 AI 面板切到「分镜成片」，选择已有分镜表或粘贴 Markdown。
2. 请求：`POST /api/workflows/[id]/agent/storyboard`，`storyboardId` 与 `storyboardMarkdown` 二选一，可带 `requirement`、`version`、`conversationId`、`profileId`。创建前校验工作流写权限与版本（409 带 `currentVersion`）。
3. 解析：服务端先用同一 Markdown 解析器/分镜表读取镜头，并匹配当前人物定义与白模。
4. AI 提示词增强：若配置了 AI 模型，为每个镜头生成适合视频模型的提示词（150–400 字），保留镜号、顺序、人物与左右/前后/朝向关系，不回写台词为字幕；失败或未配置模型时自动回退到本地提示词模板并在 `warnings` 中说明，仍可生成工作流。
5. 确定性工作流生成：为每个镜头创建一个 `video` 节点（`config.prompt` 为最终提示词、时长/画幅/模型、`characterIds`、`whiteModelId`、`referenceSource:"auto"`、`storyboardShotId`）；所有视频节点接入一个 `edit` 剪辑节点（显式 `clips` 按镜头顺序 `sourceIndex: 0..N-1`，有淡/叠转场时设 `fade`，否则 `cut`），再接入 `output` 输出节点。自动选用默认/推荐视频模型；没有可用视频模型时保留占位节点并 warning。节点/边数分别为 `N+2` 与 `N+1`。
6. 方案与应用：返回 1 个带 `storyboard` 提案的 AI 方案；消息顶部显示「AI 分镜表提案」（镜头数、时长、前 3 镜摘要）。`PATCH /api/agent/solutions/[id] {status:"applied"}` 时，服务端先以该方案中已校验的分镜同步创建/更新分镜表，再把方案标记 applied，并在响应中返回 `storyboardId`；同一轮多个方案共享同一分镜表，重复/切换应用不会重复建表；已有分镜来源会被更新并关联当前工作流（`source_format = ai`）。前端应用后显示「打开分镜表」链接。
7. 纯手动分镜 API、MCP 工具和手动导入导出均不可调用转换；助手也不会自动执行工作流或生成视频，仍需点击「运行」。

API 与数据：`lib/agent/storyboard-agent.ts` 负责转换与持久化；`lib/storyboard-workflow.ts` 是纯函数工作流构造器；`agent_solutions` 保存 `storyboard`/`storyboard_id`/`source_storyboard_id`。AI 对话历史会序列化 `storyboard` 与 `storyboardId`。

## 七、已知边界

- 分镜表、人物、白模库按创建者隔离，与素材库的归属规则一致；团队工作流协作者可编辑工作流，但不会自动获得创建者私有的分镜表/人物/白模，共享工作流中的 `characterIds`/`whiteModelId` 在他人工作区解析不到时按空上下文降级（prompt 仍使用节点内已写入的文字）。
- `.novaflow.json` 工作流分享格式保持 v1 兼容，暂不内嵌人物/白模/分镜；分镜的 JSON 分镜包会携带人物/白模快照。跨实例迁移请同时携带素材文件与分镜 JSON 包。
- 白模设计是俯视站位与机位设计（自动推导位置/关系文本），不是 3D 白模渲染器；白模参考图需从素材库引用，系统不会自动生成白模图。人物定义编辑器当前支持图片参考，不支持上传模型文件。
- 视频/图片生成节点仍只支持一张参考图；`imageGen` 节点暂未接入人物/白模选择，`video` 节点已完整接入。浏览器/Web 预览不模拟参考图注入、转场、混音与编码，以 Worker 实际导出为准。
- 没有可用 LLM 时「分镜成片」使用本地解析 + 模板回退（UI 会明确提示），普通「工作流方案」仍要求管理员配置 AI 模型；分镜成片不会自动运行工作流。
- 分镜 Markdown 为便于人读的格式，无法表达白模坐标等全部内容；无损往返请用 JSON 分镜包。

## 八、验证摘要

| 验证 | 结果 |
| --- | --- |
| 类型检查 / 单元测试 | `pnpm typecheck` 通过；**28 个测试文件 / 315 个测试**全部通过（新增 storyboard-markdown 12、storyboard-workflow 7；既有测试无修改） |
| 分镜解析 | 表格别名/`<br>`/转义管道/时长格式、标题字段块、无 # 字段块、编号 H2 回退、汇总表忽略、空文档 warning、Markdown 往返、JSON 快照校验、人物/白模 prompt 块与参考图策略 |
| API E2E（dev server + 真实 Postgres） | 上传 3 张素材 → 2 人物 + 1 白模（站位 2、关系 1）→ Markdown 解析 3 镜并导入 → MD/JSON 导出 → JSON 再导入 → 关联工作流 → AI 分镜成片 → 应用 → 分镜 v11→v12、工作流 v3→v4、5 节点/4 边；镜头 prompt 回填、`sourceFormat=ai`、对话详情带提案；重复应用不重复建表 |
| AI 提示词增强（本地 OpenAI 兼容 mock） | 3 镜全部 `AI-ENHANCED`；`enhancedShots=3`、`model=mock-model`、无回退 warning；应用后分镜 prompt 全部为增强内容（v12→v13） |
| UI E2E（Edge headless / localhost） | 分镜列表/导入预览与创建；编辑器改描述、自动保存、添加/删除镜头、人物开关、自动补全提示词；白模设计器拖动人物（25,70 → 16.3,63.5 并落库）；人物编辑器改性格并保存；AI 分镜成片从编辑器直达、提案、应用、打开分镜表；视频节点人物与白模选择（400×720 面板）与开关落库 |
| Worker 真实生成（本地 mock 视频 provider） | 单镜头视频节点（2 人物 + 白模，`referenceSource:auto`）成功运行；捕获请求 prompt 含人物设定、人物关系、白模机位、左右/前后/相对位置；`image_url` 为白模主参考图 data URL（30282 字符）；无人物/白模旧节点路径保持空上下文 |
| 删除级联 | 删除「周屿」后：林夏关系 1→0、白模站位 2→1、分镜人物引用 2/2/1→1/1/1；删除白模后分镜 `whiteModelId` 清空；测试数据（人物/白模/分镜/工作流/素材/Provider/LLM profile）清理后计数均为 0 |
| 打包版 v1.11.0（Windows，干净临时 profile） | 干净演示数据：2 人物（关系 1）、1 白模（2 站位）、3 镜分镜表；从分镜编辑器进入 AI 助手分镜成片 → 应用后工作流 v1→v2（5 节点/4 边）、分镜 v2→v3、`sourceFormat=ai`；分镜编辑自动保存 v3→v4；视频检查器 400×720，人物 2 位与白模选中落库；文档截图均来自该打包版 |
| 打包 Worker 包检查 | `desktop/runtime/dist/worker/index.js` 含 `loadCharacterGenerationContext`、`referenceSource` 解析与白模提示块；打包应用内嵌 Worker 启动正常（私有网络 mock provider 被桌面安全策略阻止，真实生成注入在 dev 环境以同一源码 + mock provider 验证） |

> 以上均为本轮真实测试记录；最终发布信息见发布说明与 handoff。

## 九、关键文件

- 纯函数：`lib/character.ts`、`lib/storyboard.ts`、`lib/storyboard-markdown.ts`、`lib/storyboard-workflow.ts`
- 服务/API：`lib/character-service.ts`、`lib/storyboard-service.ts`、`lib/agent/storyboard-agent.ts`、`app/api/characters/**`、`app/api/white-models/**`、`app/api/storyboards/**`、`app/api/workflows/[id]/agent/storyboard/route.ts`
- UI：`app/(workspace)/storyboards/**`、`app/(workspace)/characters/**`、`app/(workspace)/white-models/**`、`components/studio/studio-agent-panel.tsx`、`components/studio/node-inspector.tsx`
- Worker/迁移：`worker/engine.ts`、`lib/node-defaults.ts`、`db/0006_storyboards_characters.sql`
- 测试：`tests/storyboard-markdown.test.ts`、`tests/storyboard-workflow.test.ts`
