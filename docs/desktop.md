# Windows 桌面版

桌面版复用 Web 版的 Next.js、Node Worker 与 PostgreSQL 数据模型，但以单机单用户方式运行。

## 功能范围

保留：

- 工作流与节点编辑器
- 模型配置、预设、实时模型列表拉取
- 队列监控
- 生成历史与 Token 用量统计
- 资产库与媒体处理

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

卸载程序不会自动删除用户数据，重新安装后仍可继续使用原来的工作流和模型配置。

## 构建

```powershell
pnpm install
pnpm desktop:dist
```

输出：

```text
release\NovaFlow-Studio-Setup-1.6.3.exe
```

## 图标

品牌图标只有一个母版 `public/brand-mark.svg`，并自动生成 `public/favicon.svg`、`build/icon.svg`、多尺寸 `build/icon.ico` 与安装包图标。安装包、可执行文件、桌面快捷方式、开始菜单、任务栏、窗口、启动画面和页面左上角 Logo 均使用同一图形，可通过以下命令重建：

```powershell
pnpm desktop:icons
```

## 自动更新

Windows 安装版通过 GitHub Releases 自动更新：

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



### 安装或升级时提示 Failed to uninstall old application files

这是早期桌面测试版的已知问题：pnpm 虚拟目录中的部分路径超过 Windows 260 字符限制，NSIS 卸载器无法重命名/删除这些文件。`v1.5.7` 已把运行时的 `node_modules` 改为扁平结构（最长路径约 208 字符），并在安装器的 `customInit` 中用 Windows 长路径前缀 `\\?\` 自动清理旧版 `.pnpm` / `.pnpm.bak`。`1.4.2 → 1.5.7` 覆盖升级已实测通过。

如果从早期测试版升级仍然失败，先手动卸载旧版：

```powershell
& "$env:LOCALAPPDATA\Programs\NovaFlow Studio\Uninstall NovaFlow Studio.exe" /S
```

然后重新运行 `NovaFlow-Studio-Setup-1.5.7.exe`。安装器会自动关闭正在运行的实例。

### 启动后一直停留在加载页

查看日志：

```text
%APPDATA%\NovaFlow Studio\logs\desktop.log
```

常见原因是端口被占用或 PostgreSQL 数据目录损坏。先退出应用，确认 `NovaFlow Studio`、`postgres` 进程已结束，再重新启动。