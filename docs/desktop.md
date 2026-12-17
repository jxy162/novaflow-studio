# 桌面版（Windows + macOS）

桌面版复用 Web 版的 Next.js、Node Worker 与 PostgreSQL 数据模型，但以单机单用户方式运行。

## 功能范围

保留：

- 工作流与节点编辑器
- 模型配置、预设、实时模型列表拉取
- 队列监控
- 生成历史与 Token 用量统计
- 资产库与媒体处理
- 本地 MCP 服务：通过 Streamable HTTP、SSE 或 stdio 让外部 Agent 接入，完成素材导入、工作流编辑、视频生成与结果查看（管理后台 → MCP 服务）
- AI 助手：在 Studio 中按需求生成 2–3 套工作流方案，用户选择后应用；管理员可配置多家 LLM 服务

不包含：

- 注册
- 登录页
- 用户管理
- 账户设置
- 多用户配额管理

## 运行架构

Electron 主进程启动时会：

1. 在用户数据目录创建或启动内置 PostgreSQL；
2. 执行数据库迁移；
3. 启动本地 Next.js 服务；
4. 启动独立 Worker；
5. 打开桌面窗口；
6. 退出时停止 Worker、Web 与 PostgreSQL。

## 数据目录

Windows 默认位置：

```text
%APPDATA%\NovaFlow Studio\
  desktop-config.json
  postgres-data\
  media\
  logs\desktop.log
```

macOS 默认位置：

```text
~/Library/Application Support/NovaFlow Studio/
  desktop-config.json
  postgres-data/
  media/
  logs/desktop.log
```

卸载程序不会自动删除用户数据，重新安装后仍可继续使用原来的工作流和模型配置。

## 本地存储位置与迁移

桌面版在「管理后台 → 本地存储」提供两项本地专属设置：

- **资产库内容保存位置**：上传文件、缩略图与新生成内容（`uploads`、`thumbnails`、`generated`）所在的根目录。
- **工作流保存位置**：自动保存与导出的工作流 JSON 快照目录。

两者的默认值分别为 `<用户数据目录>/media` 与 `<用户数据目录>/media/workflows`。可以直接输入绝对路径，也可以在桌面窗口中通过系统文件夹选择器更改。修改后点击「迁移并保存」：

1. 校验目标文件夹为空或尚未创建，并检查目标路径之间、目标与当前源目录之间是否存在冲突。
2. 将上传文件、缩略图、生成内容和工作流快照复制到新位置，并对每个文件执行 SHA-256 完整性校验。
3. 全部复制与校验成功后，才在同一个数据库事务中更新资产 `storage_root`、工作流 `file_path` 与存储设置；随后清理旧文件。
4. 任一步骤失败都会回滚已复制的新文件，原文件与旧设置保持不动。

注意事项：

- 存在排队或运行中的任务时不能迁移，请先等待任务结束；迁移期间不要上传文件、运行任务或关闭应用。
- 迁移会在数据库持有一把跨 Web/Worker 的迁移锁：搬迁期间上传、导入、删除资产、保存/删除工作流和创建任务等写操作会返回 409，第二个并发迁移也会被拒绝，避免悬空引用或覆盖最新内容。
- 迁移按每个文件复制前后的指纹校验清理旧文件；如果旧文件在迁移期间被修改，会保留并报告警告。若迁移失败，回滚只清理本次创建的文件/空目录，不会递归删除目标中出现的其他文件。
- 旧版本中 `storage_root` 为空的遗留资产会按 `uploads/`、`thumbnails/` 与默认 `generated/` 前缀映射；如果旧生成目录已被自定义且无法覆盖遗留路径，迁移会明确拒绝并提示，而不会静默产生 404。
- 迁移仅涉及资产文件与工作流快照；数据库、模型配置与桌面凭据仍保存在应用数据目录。
- 默认工作流快照目录位于资产库根目录内；建议将两者迁移到两个独立文件夹，便于分别管理。
- 该设置与 `/api/desktop/storage*` 接口仅在桌面版（`NOVAFLOW_DESKTOP=true`）开放；线上 Web 版 `/settings/storage` 的字段、接口和行为保持不变。

## 平台与安装包

| 平台 | 架构 | 安装包 |
| --- | --- | --- |
| Windows | x64 | `NovaFlow-Studio-Setup-<version>.exe`（NSIS） |
| macOS | x64（Intel） | `NovaFlow-Studio-<version>-x64.dmg` |
| macOS | arm64（Apple Silicon） | `NovaFlow-Studio-<version>-arm64.dmg` |

桌面运行时按平台打包对应的原生依赖：嵌入式 PostgreSQL、ffmpeg / ffprobe、sharp 与 macOS libvips，并把 Next.js 追踪出的 `.next/node_modules` 全部物化为真实文件（不保留符号链接）。打包产物中不会包含任何 `.env` / `.env.*` 文件。

## 构建

Windows：

```powershell
pnpm install
pnpm desktop:dist
```

输出：

```text
release\NovaFlow-Studio-Setup-<version>.exe
```

macOS（需在对应架构的 macOS 机器或 GitHub Actions 上执行）：

```bash
pnpm install
pnpm desktop:dist:mac
```

输出：

```text
release/NovaFlow-Studio-<version>-<arch>.dmg
```

也可以在 GitHub Actions 中手动触发 `.github/workflows/build-macos.yml`，一次构建 `x64` 与 `arm64` 两个 DMG，并在校验签名、架构与运行时冒烟测试后上传到指定 GitHub Release。该工作流只上传 DMG，不会生成或上传 `latest-mac.yml`，也不会改动 Windows 资产。

本地（Windows）可用运行时冒烟测试检查打包后的运行时：

```powershell
pnpm desktop:prepare
node scripts/smoke-desktop-runtime.mjs
```

## 图标

品牌图标只有一个母版 `public/brand-mark.svg`，并自动生成 `public/favicon.svg`、`build/icon.svg`、多尺寸 `build/icon.ico`、`build/icon.png` 与 macOS 使用的 `build/icon-1024.png`。安装包、可执行文件、桌面快捷方式、开始菜单、任务栏、窗口、启动画面和页面左上角 Logo 均使用同一图形，可通过以下命令重建：

```powershell
pnpm desktop:icons
```

`build/icon-1024.png` 属于构建产物（已被 `.gitignore` 忽略），`pnpm desktop:prepare` 会自动生成。

## macOS 签名与首次打开

macOS 构建当前只使用 ad-hoc 签名（`identity: "-"`），不包含 Apple Developer ID 证书，也未经过 Apple 公证。

因此首次打开时 Gatekeeper 可能提示“无法验证开发者”：

- 在“应用程序”中右键 `NovaFlow Studio.app`，选择“打开”，再确认打开；
- 或前往“系统设置 → 隐私与安全性”，在安全性提示中点击“仍要打开”。

如需分发给其他用户而不出现该提示，需要配置 Developer ID 证书并对 DMG 做 Apple 公证。

## 自动更新

Windows 安装版继续通过 GitHub Releases 自动更新：

1. 应用启动后 12 秒自动检查 `jxy162/novaflow-studio` 的最新 Release；
2. 发现新版本后自动下载更新包；
3. 设置页「关于与更新」显示下载进度；
4. 下载完成后可立即重启安装，或在退出应用时自动安装；
5. 手动检查更新也在「关于与更新」页面。

发布新版本时需要把以下文件一起上传到 GitHub Release：

```text
NovaFlow-Studio-Setup-<version>.exe
NovaFlow-Studio-Setup-<version>.exe.blockmap
latest.yml
```

缺少 `latest.yml` 或 blockmap 时，应用内自动更新无法工作。

macOS 版本暂不支持应用内自动更新，也不会生成 `latest-mac.yml`：

- 「关于与更新」页面会显示提示，并隐藏检查更新按钮；
- 需要从 GitHub Releases 手动下载最新的 `NovaFlow-Studio-<version>-<arch>.dmg` 进行覆盖安装。

## 故障排查（Windows）

### 安装或升级时提示 Failed to uninstall old application files

这是早期桌面测试版的已知问题：pnpm 虚拟目录中的部分路径超过 Windows 260 字符限制，NSIS 卸载器无法重命名/删除这些文件。`v1.5.7` 已把运行时的 `node_modules` 改为扁平结构（最长路径约 208 字符），并在安装器的 `customInit` 中用 Windows 长路径前缀 `\\?\` 自动清理旧版 `.pnpm` / `.pnpm.bak`。`1.4.2 → 1.5.7` 覆盖升级已实测通过。

如果从早期测试版升级仍然失败，先手动卸载旧版：

```powershell
& "$env:LOCALAPPDATA\Programs\NovaFlow Studio\Uninstall NovaFlow Studio.exe" /S
```

然后重新运行 `NovaFlow-Studio-Setup-<version>.exe`。安装器会自动关闭正在运行的实例。

### 启动后一直停留在加载页

查看日志：

```text
%APPDATA%\NovaFlow Studio\logs\desktop.log
```

常见原因是端口被占用或 PostgreSQL 数据目录损坏。先退出应用，确认 `NovaFlow Studio`、`postgres` 进程已结束，再重新启动。

## 故障排查（macOS）

### 首次打开提示无法验证开发者

见上文「macOS 签名与首次打开」。如果应用是从网络下载的 DMG 复制而来，确认来源可信后可移除隔离属性：

```bash
xattr -dr com.apple.quarantine "/Applications/NovaFlow Studio.app"
```

### 启动后一直停留在加载页

查看日志：

```text
~/Library/Application Support/NovaFlow Studio/logs/desktop.log
```

常见原因是端口被占用或 PostgreSQL 数据目录损坏。先退出应用，确认 `NovaFlow Studio`、`postgres` 进程已结束，再重新启动。
