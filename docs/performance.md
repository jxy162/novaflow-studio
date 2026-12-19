# Studio 画布性能优化与基准（v1.8.0）

本次优化针对两个核心场景：**节点较多时画布的平移/缩放/空闲开销**，以及**编辑节点配置时的输入延迟**。基准在 Windows 11、Electron 45.7.0 上执行（测试机为 120Hz 显示环境，空闲 RAF 帧间隔约 8.3ms），使用临时 userData 启动真实桌面应用与生产构建。

## 一、基准方法

使用仓库内的 `scripts/studio-perf-bench.mjs`：

```powershell
pnpm desktop:prepare
$env:NOVAFLOW_DEV_ELECTRON="1"
node scripts/studio-perf-bench.mjs baseline
# 或对打包应用：
node scripts/studio-perf-bench.mjs packaged
```

脚本通过 API 创建一个 **144 节点 / 102 连接** 的合成图：

- 24 条 `prompt → video → output` 简单链路（72 节点）
- 6 条 `prompt → video → camera → output` 运镜链路（24 节点，含 6 个 3D 预演预览）
- 6 条 `prompt → video → edit → output` 剪辑链路（24 节点，含 6 个紧凑时间轴）
- 6 条 `prompt → video → stitch → output` 拼接链路（24 节点，含 6 个紧凑时间轴）

导航到 `/studio/<id>` 后测量：

1. 初始渲染：导航到全部 `.react-flow__node` 数量的 DOM 完成时间。
2. 2 秒空闲：页面内 RAF 帧间隔 + CDP `Performance.getMetrics` 主线程 TaskDuration/ScriptDuration。
3. 平移/缩放：CDP 向画布发送 40 次真实滚轮事件（每次间隔 16ms），统计帧间隔、长任务、TaskDuration。
4. 编辑输入：选中提示词节点，在检查器中连续输入 40 个字符；每次输入后等待两帧并记录延迟。相机检查项见下。
5. 堆内存：CDP `JSHeapUsedSize`。

数值受机器与冷启动影响；下表为多次运行的区间或代表值。

## 二、优化前后对比（144 节点 / 102 连接）

| 指标 | v1.7.1（优化前） | v1.8.0（优化后） |
| --- | ---: | ---: |
| 初始渲染（全部节点挂载） | 约 5.2–7.4 s | **约 0.64 s**（约 8–11×） |
| 2 s 空闲主线程 TaskDuration | 约 2038–2067 ms（≈99%） | **73–80 ms**（约 −96%） |
| 2 s 空闲 ScriptDuration | 约 1976–2008 ms | **8 ms** |
| 平移/缩放平均帧间隔 | 约 17–25 ms | **约 9.0 ms**（120Hz 环境） |
| 平移/缩放 p95 帧间隔 | 25–42 ms | **8.5 ms** |
| 平移/缩放主线程耗时（40 次滚轮） | 2909–3260 ms | **约 301 ms** |
| 提示词连续输入 40 字符：平均 / p95 | 56–70 ms / 66–84 ms | **16.7 ms / 20 ms** |
| 提示词输入 >50ms 次数 | 40 / 40 | **0 / 40** |
| 相机节点名称输入（8 字符）：平均 | 57–68 ms | **约 14 ms** |
| 相机时长输入（4 次变更）：平均 / p95 | （首次优化后 42.4 / 54.5 ms） | **18.0 / 24.9 ms** |
| 空闲堆内存 | 101–116 MB | **41–50 MB** |

> v1.8.0 最终打包应用（`release/win-unpacked`）复测：初始渲染 **617ms**、2s 空闲 TaskDuration **78ms**、平移/缩放 TaskDuration **309ms**（平均帧间隔 9.0ms / p95 8.5ms）、提示词输入平均 **16.69ms** / p95 **19.9ms**、空闲堆内存 **47MB**，与开发运行时结果一致。

说明：输入测量包含等待两帧（120Hz 下约 16.7ms 的帧节拍下限），因此约 16–17ms 代表**处理已完全落在一个刷新节拍内**，并非每字符 CPU 耗时 17ms；优化前 >50ms 表示跨多帧并出现肉眼可感卡顿。

### 相机 / 3D 预演专项（真实打包运行时）

- 紧凑相机预览：可见节点在离屏/加载前使用占位，IntersectionObserver + 60ms 延迟懒挂载；离开视口 400px 外卸载 WebGL 场景。初始 6 个相机节点中仅可见的 2 个创建 canvas，其余 4 个保留占位；滚动/缩放到相应区域后会按需挂载。
- 完整 3D 预演台：选中相机节点后 canvas 正常挂载；播放、暂停、机位视图切换、OrbitControls 拖拽（截图内容变化）均通过。
- 相机名称输入：平均约 14.0ms、p95 16.7ms，无 >50ms 输入。
- 相机时长输入：通过 45ms 轨迹几何重建去抖，从首版优化后的 42.4ms 降到平均 18.0ms、p95 24.9ms，无 >50ms 输入。
- 3D 场景的 `requestAnimationFrame` 仅在**播放**或 **OrbitControls 交互（含 420ms 惯性收尾）**期间运行；暂停时按需单帧渲染（初始化、配置变化、拖动进度条、切换视图）。

### 300 节点扩展性

同一脚本将合成图调整为 **300 节点 / 200 连接**（100 条简单视频链路）：

| 指标 | 结果 |
| --- | ---: |
| 初始渲染（全部节点挂载） | 约 1.50 s |
| 平移/缩放平均帧间隔 / p95 | 8.69 ms / 8.5 ms |
| 平移/缩放主线程耗时（40 次滚轮） | 302 ms |
| 提示词输入 40 字符：平均 / p95 | 17.46 ms / 24.3 ms |
| 空闲堆内存 | 30 MB |

## 三、实现要点

1. **隔离 viewport 订阅**：`useViewport()` 从 `StudioEditor` 移到独立的 `FloatingNodePanelFrame`。平移/缩放不再触发整个画布（节点、检查器、侧栏、日志）重渲染，只更新浮窗位置；浮窗通过稳定的 `children` 引用跳过检查器主体。
2. **拆分节点 Context**：`StudioNodeActionsContext` 只保留稳定动作；新增 `StudioNodeTimelineContext`，只有编辑/拼接节点内的 `StudioNodeTimelinePreview` 订阅它。提示词文本、节点位置、选中状态变化不再导致全部节点重渲染。
3. **时间轴缓存**：`components/studio/timeline-derived.ts` 以 Map 索引重写视频来源/时长估算；`timelineDependencySignature` 只包含影响时间轴的字段（视频/相机/剪辑/拼接节点的类型、标签、额外端口、clips/count/duration/assetId 与资产时长/缩略图）。编辑提示词文本、拖动位置、选区变化时签名不变，`timelineClipsByNode` 保持同一引用；仅在相关字段、边或资产变化时重建（纯函数测试见 `tests/studio-timeline-derived.test.ts`）。
4. **组件 memo 与稳定 props**：`StudioFlowNode`、`ClipTimeline`、`CameraPrevisStage`、`NodePalette`、`StudioMiniMap` 使用 `React.memo`；`NodePalette` 的 `addNode` 与 React Flow 的选中/双击/拖拽/连接/拖放回调、`fitViewOptions`、默认边选项、MiniMap 配色均稳定化；移除初始化时的 `console.log(flow-init, …)` 与全局 `useViewport`。
5. **历史快照去克隆**：节点/边状态全部不可变更新，历史上每步只保存数组引用切片，取代每次 `structuredClone` 整个图（原每次输入/拖动可能复制数百节点）。撤销/重做与自动保存回归通过。
6. **3D 预演按需渲染**：
   - 将永久 60fps RAF 改为按需渲染，仅在播放/OrbitControls 交互时运行 RAF；
   - 紧凑预览基于 IntersectionObserver 懒挂载/卸载；
   - 轨迹几何（TubeGeometry、标签、关键帧）重建去抖 45ms，避免连续输入/滑块拖动反复重建；
   - 组件级 memo 使未变更的相机节点跳过重渲染。
7. **修复节点拖动未保存**：`onNodeDragStop` 现在标记 dirty 并触发自动保存（此前拖拽后位置可能不持久化）；回归验证节点拖动后的坐标已写入工作流。

## 四、功能回归

- `pnpm typecheck`、`pnpm test`（**21 个测试文件 / 192 个测试**）、`pnpm build`、`pnpm desktop:prepare`：通过。
- Studio 回归（真实 Electron / CDP）：
  - 提示词输入 → 1.4s 自动保存 → `version` 递增且文本落库；
  - 撤销/重做恢复正确文本并持久化；
  - 节点面板新增图片输入节点，检查器切换到新节点，图数量与数据库版本递增；
  - 拖动新节点后位置变化并自动保存；
  - 无运行时异常。
- 相机回归：紧凑预览 canvas 尺寸约 217×149；完整舞台 canvas 挂载；播放、暂停、机位视图、OrbitControls、名称输入、时长输入均通过（见 `camera-check` 临时脚本记录）。
- 既有 Agent/MCP 单元与路由测试 188 项继续通过，新增 4 项时间轴缓存/签名测试 + 1 项相机测试兼容性更新，共 192 项。
