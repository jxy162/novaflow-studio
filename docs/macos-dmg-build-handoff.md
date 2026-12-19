# NovaFlow Studio 1.6.6 macOS DMG 构建交接文档

> 交接日期：2026-12-15  
> 仓库：`jxy162/novaflow-studio`  
> 版本：`1.6.6`  
> 分支：`main`  
> 基线提交：`ee43cc32ef426305ce945329445e70e5e6e585aa`  
> 当前状态：工作区有未提交的跨平台改动；**尚未创建 macOS 工作流，尚未执行 macOS 构建、签名验证、上传或推送。**
>
> **接手后更新（2026-12-17）**：以下 §0–§9 保留交接时的原始记录；v1.6.6 初始交付结果见 §10，UX 升级与修复版本 **v1.6.7** 的发布记录见 §11，本地存储位置配置与迁移版本 **v1.6.8** 的发布记录见 §12。

## 0. 本次交接范围

按最新要求，本轮只编写构建交接文档，不继续修改业务代码、不创建 GitHub Actions 工作流、不执行 macOS 构建，也不提交或推送。

接手人员需要基于当前未提交改动完成：

1. 创建 `.github/workflows/build-macos.yml`；
2. 在真实 macOS runner 上构建 `x64` 与 `arm64` 两个 DMG；
3. 校验 ad-hoc 签名、应用元数据、Mach-O 架构与桌面运行时；
4. 将 DMG 上传到已有 `v1.6.6` Release；
5. 确认原 Windows 资产完全未变后再结束任务。

## 1. 目标与硬性约束

### 1.1 目标产物

| 平台 | Runner 建议 | 产物 |
| --- | --- | --- |
| macOS Intel (x64) | `macos-15-intel` | `release/NovaFlow-Studio-1.6.6-x64.dmg` |
| macOS Apple Silicon (arm64) | `macos-15` | `release/NovaFlow-Studio-1.6.6-arm64.dmg` |

目标 Release：

- Tag：`v1.6.6`
- Release ID：`481895674`
- 链接：<https://github.com/jxy162/novaflow-studio/releases/tag/v1.6.6>
- 非 draft、非 prerelease。

### 1.2 macOS 发布策略

当前策略是**仅 ad-hoc 签名**，不是 Developer ID 签名：

- `mac.identity: "-"`
- `mac.hardenedRuntime: false`
- `mac.notarize: false`
- `dmg.sign: false`
- `dmg.writeUpdateInfo: false`
- **禁止生成或上传 `latest-mac.yml`**
- macOS 禁用应用内自动更新，界面提示用户从 GitHub Releases 手动下载 DMG
- 文档和最终说明中不得宣称“已使用 Apple Developer ID 签名”或“已通过 Apple 公证”
- 必须说明首次打开可能触发 Gatekeeper，用户需右键应用选择“打开”，或在“系统设置 → 隐私与安全性”中允许打开

### 1.3 不得破坏的现有内容

上传 DMG 时不得删除、覆盖或修改 Windows Release 资产。原有 3 个资产为：

| 资产名 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `latest.yml` | 359 | `40f2095679177acc99925b60c4c4778811c3fc9e40b1a591b12bff320f2d881b` |
| `NovaFlow-Studio-Setup-1.6.6.exe` | 208841050 | `4a04b0104281852294aaf33b5484951befb4b54f02490435695a40e14300816b` |
| `NovaFlow-Studio-Setup-1.6.6.exe.blockmap` | 215495 | `1bb545c8abcdcdc9499c371c4221741287fb3e8941f1792e2892843911b67356` |

此外：

- 不得破坏 Windows NSIS 构建、Windows 自动更新和既有 runtime 结构；
- 不得删除或修改历史 `release/` 文件、未跟踪的 `.tmp-*` 文件；
- 不得使用 `git add -A`；
- 不得读取、输出、记录或提交 `.env`、`.env.*` 内容；
- 不得输出或写入 GitHub token、SSH 私钥等凭据。

## 2. 当前工作区状态

### 2.1 已修改但未提交的文件

- `app/(workspace)/about/about-client.tsx`
- `desktop/main.cjs`
- `desktop/postgres-manager.cjs`
- `desktop/updater.ts`
- `desktop/updater.bundle.cjs`
- `docs/desktop.md`
- `electron-builder.yml`
- `package.json`
- `pnpm-lock.yaml`
- `scripts/build-icons.mjs`
- `scripts/build-desktop-runtime.mjs`
- `types/novaflow-updater.d.ts`

### 2.2 未跟踪的新文件

- `scripts/smoke-desktop-runtime.mjs`

### 2.3 尚未创建的必需文件

- `.github/workflows/build-macos.yml`

### 2.4 文件格式注意事项

- `electron-builder.yml` 当前包含 **UTF-8 BOM**。后续使用脚本修改时必须保留 BOM，已验证 `electron-builder` 可以正常解析该文件。
- `docs/desktop.md` 当前末尾缺少换行符。提交前如处理该文件，应补齐末尾换行，但不要顺带改写无关内容。
- 仓库在 Windows 上检出时 Git 会提示 LF/CRLF 转换警告，属于当前换行配置行为；`git diff --check` 除这些提示外未发现实际空白错误。

### 2.5 提交/推送状态

- 当前 `HEAD`：`ee43cc3`
- 以上改动均未提交、未推送
- 尚未触发任何 GitHub Actions 构建

## 3. 已完成的跨平台改动

### 3.1 桌面运行时打包（`scripts/build-desktop-runtime.mjs`）

已支持平台：

- Windows x64
- macOS x64
- macOS arm64

关键改动：

1. **平台/架构校验**
   - 非 Windows/macOS 平台直接报错；
   - Windows 仅允许 x64；
   - macOS 仅允许 x64/arm64。

2. **pnpm 符号链接物化**
   - 递归复制并 dereference pnpm 虚拟 store 中的符号链接；
   - 将 `.next/node_modules` 中 Next.js tracing 出的链接全部物化为真实目录/文件；
   - 打包完成后校验 `.next/node_modules` 中没有残留 symlink，避免安装到用户机器后链接指向不存在路径。

3. **环境变量隔离**
   - 复制时跳过 `.env`、`.env.*`；
   - 打包结束后再遍历 runtime 删除并校验不存在任何环境文件。

4. **symlink 安全校验**
   - 校验 runtime 内不存在悬空 symlink 或指向 runtime 外部路径的 symlink。

5. **Unix 可执行权限**
   - macOS 下复制二进制、dylib 等文件后设置/保留可执行权限；
   - `ffmpeg`、`ffprobe`、PostgreSQL 的 `initdb`、`postgres`、`pg_ctl` 显式设置为 `0755`。

6. **sharp 与 libvips**
   - 从 workspace 解析当前平台对应的 `@img/sharp-${platform}-${arch}`；
   - macOS 额外解析并复制 `@img/sharp-libvips-darwin-${arch}`；
   - 校验 sharp 声明的平台包/libvips 版本与实际安装版本一致；
   - 将 `sharp`、平台 native module 与 libvips 包覆盖到 runtime 的扁平 `server/node_modules`，避免 Next.js standalone tracing 丢失 libvips 动态库。

7. **ffmpeg 与 ffprobe**
   - `ffmpeg` 继续使用 `ffmpeg-static`；
   - Windows 继续使用 `ffprobe-static`，保持原 Windows 行为不变；
   - macOS 改用架构匹配的 `@ffprobe-installer/darwin-${arch}`；
   - 原因：`ffprobe-static@3.1.0` 的 `darwin/arm64` 目录仍提供 x86_64 二进制，直接用于 arm64 构建会导致架构错误。

8. **嵌入式 PostgreSQL**
   - Windows 使用 `@embedded-postgres/windows-x64`；
   - macOS 按架构使用 `@embedded-postgres/darwin-x64` 或 `@embedded-postgres/darwin-arm64`；
   - 复制 `native/` 目录到 `runtime/postgres`，并校验 `initdb`、`postgres`、`pg_ctl` 存在。

9. **PostgreSQL 管理器打包**
   - 使用 esbuild 将 `desktop/postgres-manager.cjs` 打包为 `runtime/postgres-manager.bundle.cjs`，使 `app.asar` 不依赖外部 `node_modules`。

10. **运行时元数据**
    - 写入 `runtime/runtime.json`，记录构建时间、平台与架构。

### 3.2 Electron 主进程与 PostgreSQL 管理器

`desktop/main.cjs`：

- 按平台生成可执行后缀：Windows 使用 `.exe`，macOS 不使用后缀；
- `PATH` 使用 `path.delimiter`，修复 macOS/Linux 下使用分号拼接环境变量的问题；
- macOS 使用 `icon.png`，Windows 继续使用 `icon.ico`；
- macOS 不调用 `BrowserWindow.setIcon()`（macOS 使用应用 Bundle 图标）；
- 更新安装器锁文件等待逻辑仅限 Windows packaged 环境执行，避免 macOS 误判。

`desktop/postgres-manager.cjs`：

- `initdb`、`postgres`、`pg_ctl` 均按平台拼接 `.exe` 后缀；
- macOS 直接使用无后缀二进制；
- 继续沿用原有启动、就绪检查、创建数据库与优雅停止流程。

### 3.3 自动更新隔离与 macOS 手动更新提示

`desktop/updater.ts` / `desktop/updater.bundle.cjs`：

- 新增更新状态 `unsupported`；
- `AUTOMATIC_UPDATES_SUPPORTED = process.platform === "win32"`；
- 仅 Windows 配置 `electron-updater` 事件、自动检查、自动下载和静默安装；
- macOS 上 IPC handler 仍然全部注册，调用 `check`/`download`/`install` 会安全返回 `unsupported` 或 `false`，不会因未初始化 `autoUpdater` 而崩溃；
- `updater:version` 返回 `version`、`packaged`、`platform`；
- Windows 保持原有更新行为：自动检查、非差分完整包下载、退出时安装；
- macOS 不执行应用启动时的自动检查，也不会读取 `latest-mac.yml`。

`app/(workspace)/about/about-client.tsx`：

- 读取并展示当前平台安装版标识；
- 当状态为 `unsupported` 时，展示“请从 GitHub Releases 下载最新 DMG”的提示；
- macOS 下隐藏“检查更新”按钮，避免误导用户；
- Web 版/开发模式行为保持不变。

`types/novaflow-updater.d.ts`：

- 更新 `NovaFlowUpdateState.status` 联合类型，加入 `unsupported`。

### 3.4 打包配置与依赖

`electron-builder.yml` 已加入 macOS 配置：

- `mac.target: [dmg]`
- `mac.icon: build/icon-1024.png`
- `mac.category: public.app-category.video`
- `mac.identity: "-"`
- `mac.hardenedRuntime: false`
- `mac.gatekeeperAssess: false`
- `mac.notarize: false`
- `mac.minimumSystemVersion: "13.0"`
- `mac.artifactName: NovaFlow-Studio-${version}-${arch}.${ext}`
- `dmg.writeUpdateInfo: false`
- `dmg.sign: false`

`package.json` / `pnpm-lock.yaml`：

- 增加脚本 `desktop:dist:mac`；
- 将平台原生依赖放入 `optionalDependencies`，避免跨平台安装时因其他平台包失败；
- 增加 macOS 所需的 `@embedded-postgres/darwin-*` 与 `@ffprobe-installer/darwin-*`；
- 将 macOS 包加入 `pnpm.onlyBuiltDependencies`；
- 版本锁定为：
  - `electron@45.7.0`
  - `electron-builder@26.18.0`
  - `app-builder-lib@26.18.0`
  - `@electron/osx-sign@1.3.3`

`scripts/build-icons.mjs`：

- 在原有图标生成基础上增加 `build/icon.png` 与 macOS 使用的 `build/icon-1024.png`；
- 继续由同一母版 `public/brand-mark.svg` 生成。

### 3.5 桌面运行时冒烟测试（`scripts/smoke-desktop-runtime.mjs`）

新增的冒烟测试用于在已构建 runtime 上验证实际可运行性：

- 校验 runtime 目录、必需脚本与 `postgres-manager.bundle.cjs`；
- 递归检查不存在 `.env` / `.env.*`；
- 检查不存在悬空或逃逸 runtime 的 symlink；
- 检查 `.next/node_modules` 已物化且包含 `package.json`；
- 执行 `ffmpeg -version`、`ffprobe -version`；
- 执行 `initdb --version`、`postgres --version`、`pg_ctl --version`；
- 校验 sharp、平台 native module、libvips 与关键运行时模块存在；
- 在 macOS 上使用 `lipo` / `file` 校验 ffmpeg、ffprobe、PostgreSQL、sharp native module、libvips dylib 的 Mach-O 架构；
- 通过 runtime 中打包的 sharp 执行 16×16 → 8×8 PNG 转换，验证 native 依赖可加载；
- 启动嵌入式 PostgreSQL，执行 `SELECT 1`；
- 执行 runtime 内的数据库迁移脚本；
- 启动 Next.js standalone server 并检查 `/api/health` 返回 `{"status":"ok"}`；
- 启动 worker 并确认出现 `worker booting` 日志；
- 对临时数据库密码、URL、auth secret、encryption key 做日志脱敏。

使用方式：

```powershell
# Windows 本机
pnpm desktop:prepare
node scripts/smoke-desktop-runtime.mjs
```

```bash
# macOS CI，在挂载/复制 DMG 后
node scripts/smoke-desktop-runtime.mjs "/path/to/NovaFlow Studio.app/Contents/Resources/runtime" --expected-arch x64
node scripts/smoke-desktop-runtime.mjs "/path/to/NovaFlow Studio.app/Contents/Resources/runtime" --expected-arch arm64
```

## 4. 已完成的本地验证

以下验证已在上一轮于 Windows 环境完成：

| 验证项 | 命令 | 结果 |
| --- | --- | --- |
| 冻结锁文件安装 | `pnpm install --frozen-lockfile` | 通过 |
| TypeScript 检查 | `pnpm typecheck` | 通过 |
| 单元测试 | `pnpm test` | 9 个测试文件、41 个测试通过 |
| 桌面 runtime 准备 | `pnpm desktop:prepare` | 通过 |
| Windows runtime 冒烟测试 | `node scripts/smoke-desktop-runtime.mjs` | 通过 |
| Windows 隔离目录打包 | `pnpm exec electron-builder --win dir --x64 --config.directories.output=.tmp-win-verify` | 通过，临时目录已清理 |
| Docker 构建 | `docker build -t novaflow-studio:local-verify .` | 通过 |
| 空白错误检查 | `git diff --check` | 仅 CRLF 提示，无实际空白错误 |

### 尚未执行的验证（必须在 macOS 或 macOS CI 上完成）

- macOS x64 / arm64 的 `pnpm desktop:prepare`
- macOS x64 / arm64 的 electron-builder DMG 打包
- ad-hoc 签名验证与嵌套二进制签名检查
- `hdiutil` 挂载 DMG、复制 `.app`
- macOS runtime 冒烟测试（包括 Mach-O 架构、sharp/libvips、PostgreSQL、ffmpeg/ffprobe）
- Gatekeeper 首次打开行为
- GitHub Actions 工作流执行
- Release 上传与 Windows 资产未变验证

## 5. 下一步：创建 `.github/workflows/build-macos.yml`

建议使用单独的 workflow，仅 `workflow_dispatch` 手动触发，避免 push/PR 自动产生 Release 构建。

### 5.1 推荐设计

- `build` job 矩阵：
  - `x64` → `macos-15-intel`
  - `arm64` → `macos-15`
- `build` job 权限：`contents: read`
- `release` job 权限：`contents: write`
- `build` job 完成依赖安装、typecheck、test、runtime 准备、边界校验、DMG 构建、DMG 挂载与复制、Bundle 元数据校验、签名校验、Mach-O 架构校验、runtime 冒烟测试，并上传单个 DMG artifact；
- `release` job 下载 artifact，校验只有两个 DMG 且没有 `latest-mac.yml`，记录上传前的 Windows 资产信息，仅上传 DMG，然后通过 GitHub API 对比确认 Windows 资产未变；
- 不设置 `CSC_IDENTITY_AUTO_DISCOVERY=false`。已核对 `app-builder-lib@26.18.0`：`identity: "-"` 会显式创建 ad-hoc Identity，无需伪造证书环境变量。

### 5.2 可直接采用的 workflow 草稿

以下为建议草稿，尚未在本仓库创建或实际运行；接手后先创建并提交，再通过 `workflow_dispatch` 触发。

```yaml
name: Build macOS DMG

on:
  workflow_dispatch:
    inputs:
      release_tag:
        description: Existing GitHub Release tag
        required: true
        default: v1.6.6
        type: string

permissions:
  contents: read

jobs:
  build:
    name: Build ${{ matrix.arch }}
    runs-on: ${{ matrix.runner }}
    strategy:
      fail-fast: false
      matrix:
        include:
          - arch: x64
            runner: macos-15-intel
          - arch: arm64
            runner: macos-15

    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v4
        with:
          version: 10.34.0

      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: pnpm

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Typecheck
        run: pnpm typecheck

      - name: Test
        run: pnpm test

      - name: Prepare desktop runtime
        run: pnpm desktop:prepare

      - name: Validate runtime boundaries
        shell: bash
        run: |
          set -euo pipefail

          STANDALONE_OUTPUT="$(find .next/standalone -maxdepth 3 \( -name runtime -o -name release \) -print | head -n 5)"
          if [ -n "$STANDALONE_OUTPUT" ]; then
            echo "::error::.next/standalone contains unexpected runtime/release output"
            echo "$STANDALONE_OUTPUT"
            exit 1
          fi

          ENV_FILES="$(find desktop/runtime \( -name '.env' -o -name '.env.*' \) -print | head -n 5)"
          if [ -n "$ENV_FILES" ]; then
            echo "::error::desktop/runtime contains environment files"
            echo "$ENV_FILES"
            exit 1
          fi

          for dir in .next/standalone/.next/node_modules desktop/runtime/server/.next/node_modules; do
            if [ -d "$dir" ]; then
              SYMLINKS="$(find "$dir" -type l -print | head -n 5)"
              if [ -n "$SYMLINKS" ]; then
                echo "::error::$dir contains symlinks that were not materialized"
                echo "$SYMLINKS"
                exit 1
              fi
            fi
          done

      - name: Build DMG
        shell: bash
        env:
          ARCH: ${{ matrix.arch }}
          VERSION: 1.6.6
        run: |
          set -euo pipefail
          pnpm exec electron-builder --mac dmg --${ARCH} --publish never
          test -f "release/NovaFlow-Studio-${VERSION}-${ARCH}.dmg"
          if [ -e release/latest-mac.yml ]; then
            echo "::error::latest-mac.yml must not be generated for macOS builds"
            exit 1
          fi

      - name: Verify DMG bundle, signature, architecture, and runtime
        shell: bash
        env:
          ARCH: ${{ matrix.arch }}
          VERSION: 1.6.6
        run: |
          set -euo pipefail

          MOUNT_DIR="$(mktemp -d)"
          COPY_DIR="$(mktemp -d)"
          cleanup() {
            hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || true
            rm -rf "$MOUNT_DIR" "$COPY_DIR"
          }
          trap cleanup EXIT

          hdiutil attach -nobrowse -readonly \
            -mountpoint "$MOUNT_DIR" \
            "release/NovaFlow-Studio-${VERSION}-${ARCH}.dmg"

          APP_PATH="$(find "$MOUNT_DIR" -maxdepth 2 -name 'NovaFlow Studio.app' -type d -print | head -n 1)"
          test -n "$APP_PATH"
          ditto "$APP_PATH" "$COPY_DIR/NovaFlow Studio.app"
          hdiutil detach "$MOUNT_DIR" -quiet

          APP="$COPY_DIR/NovaFlow Studio.app"
          PLIST="$APP/Contents/Info.plist"

          test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$PLIST")" = "studio.novaflow.desktop"
          test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$PLIST")" = "$VERSION"
          test "$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$PLIST")" = "13.0"

          codesign --verify --deep --strict --verbose=2 "$APP"
          SIGN_INFO="$(codesign --display --verbose=4 "$APP" 2>&1)"
          printf '%s\n' "$SIGN_INFO"
          printf '%s\n' "$SIGN_INFO" | grep -q 'Signature=adhoc'

          WANTED="x86_64"
          if [ "$ARCH" = "arm64" ]; then
            WANTED="arm64"
          fi

          MAIN="$APP/Contents/MacOS/NovaFlow Studio"
          FRAMEWORK="$APP/Contents/Frameworks/Electron Framework.framework/Electron Framework"

          for binary in "$MAIN" "$FRAMEWORK"; do
            test -f "$binary"
            ARCHS="$(lipo -archs "$binary" 2>/dev/null || file -b "$binary")"
            printf '%s: %s\n' "$binary" "$ARCHS"
            printf '%s\n' "$ARCHS" | grep -Fq "$WANTED"
          done

          node scripts/smoke-desktop-runtime.mjs \
            "$APP/Contents/Resources/runtime" \
            --expected-arch "$ARCH"

      - uses: actions/upload-artifact@v4
        with:
          name: dmg-${{ matrix.arch }}
          path: release/NovaFlow-Studio-1.6.6-${{ matrix.arch }}.dmg
          if-no-files-found: error

  release:
    name: Upload DMGs to release
    needs: build
    runs-on: ubuntu-latest
    permissions:
      contents: write

    steps:
      - uses: actions/download-artifact@v4
        with:
          pattern: dmg-*
          path: release
          merge-multiple: true

      - name: Validate downloaded artifacts
        shell: bash
        run: |
          set -euo pipefail
          test -f release/NovaFlow-Studio-1.6.6-x64.dmg
          test -f release/NovaFlow-Studio-1.6.6-arm64.dmg
          test ! -e release/latest-mac.yml
          test "$(find release -maxdepth 1 -type f | wc -l | tr -d ' ')" = "2"

      - name: Snapshot existing Windows assets
        shell: bash
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ inputs.release_tag }}
        run: |
          set -euo pipefail
          gh api "repos/${GITHUB_REPOSITORY}/releases/tags/${RELEASE_TAG}" > /tmp/release-before.json
          jq -S '[
            .assets[]
            | select(
                .name == "latest.yml"
                or .name == "NovaFlow-Studio-Setup-1.6.6.exe"
                or .name == "NovaFlow-Studio-Setup-1.6.6.exe.blockmap"
              )
            | {name, size, digest}
          ] | sort_by(.name)' /tmp/release-before.json > /tmp/windows-assets-before.json
          test "$(jq 'length' /tmp/windows-assets-before.json)" -eq 3

      - name: Upload DMGs only
        shell: bash
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ inputs.release_tag }}
        run: |
          set -euo pipefail
          gh release upload "$RELEASE_TAG" \
            release/NovaFlow-Studio-1.6.6-x64.dmg \
            release/NovaFlow-Studio-1.6.6-arm64.dmg \
            --repo "$GITHUB_REPOSITORY" \
            --clobber

      - name: Verify release and unchanged Windows assets
        shell: bash
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ inputs.release_tag }}
        run: |
          set -euo pipefail
          gh api "repos/${GITHUB_REPOSITORY}/releases/tags/${RELEASE_TAG}" > /tmp/release-after.json
          jq -S '[
            .assets[]
            | select(
                .name == "latest.yml"
                or .name == "NovaFlow-Studio-Setup-1.6.6.exe"
                or .name == "NovaFlow-Studio-Setup-1.6.6.exe.blockmap"
              )
            | {name, size, digest}
          ] | sort_by(.name)' /tmp/release-after.json > /tmp/windows-assets-after.json
          diff -u /tmp/windows-assets-before.json /tmp/windows-assets-after.json

          for name in NovaFlow-Studio-1.6.6-x64.dmg NovaFlow-Studio-1.6.6-arm64.dmg; do
            jq -e --arg name "$name" '.assets[] | select(.name == $name)' /tmp/release-after.json >/dev/null
          done

          if jq -e '.assets[] | select(.name == "latest-mac.yml")' /tmp/release-after.json >/dev/null; then
            echo "::error::latest-mac.yml must not exist in the release"
            exit 1
          fi

          {
            echo "## macOS 1.6.6 DMG"
            echo
            echo "- Release: https://github.com/${GITHUB_REPOSITORY}/releases/tag/${RELEASE_TAG}"
            echo
            sha256sum release/*.dmg
            ls -lh release/*.dmg
          } >> "$GITHUB_STEP_SUMMARY"
```

## 6. 构建触发与监控

提交并推送后，可通过 GitHub Actions API 或 `gh` 手动触发：

```powershell
gh workflow run build-macos.yml --ref main -f release_tag=v1.6.6
gh run list --workflow=build-macos.yml --limit 5
gh run watch <run-id>
```

如果使用 REST API 触发：

```powershell
$body = @{
  ref = "main"
  inputs = @{ release_tag = "v1.6.6" }
} | ConvertTo-Json

Invoke-RestMethod -Method Post `
  -Uri "https://api.github.com/repos/jxy162/novaflow-studio/actions/workflows/build-macos.yml/dispatches" `
  -Headers $headers -ContentType "application/json" -Body $body
```

不要将获取到的 token 打印、记录或写入文件。

## 7. CI 首轮重点关注与已知风险

1. **ad-hoc 签名与 `--timestamp`**
   - 已检查 `@electron/osx-sign@1.3.3`：未显式配置 timestamp 时可能默认向 `codesign` 传入 `--timestamp`。
   - 当前 `electron-builder.yml` 的 `mac` 下已配置：

     ```yaml
     timestamp: "none"
     ```

   - 该配置已由真实 macOS x64/arm64 CI 验证通过，用于 ad-hoc 签名，必须保留。
   - 不要修改 `node_modules` 内依赖源码。

2. **不要设置 `CSC_IDENTITY_AUTO_DISCOVERY=false`**
   - `app-builder-lib@26.18.0` 的 ad-hoc 签名路径不依赖该变量；
   - `identity: "-"` 已在 `MacTargetHelper.findSigningIdentity()` 中处理。

3. **嵌套 Mach-O 签名**
   - 重点关注 runtime 内 `sharp.node`、libvips dylib、ffmpeg/ffprobe、PostgreSQL 二进制是否被正确签名；
   - 失败时检查 `codesign --verify --deep --strict` 输出，不要通过关闭校验绕过。

4. **macOS arm64 ffprobe**
   - 已改为 `@ffprobe-installer/darwin-arm64`；
   - 仍需由 CI 的 `smoke-desktop-runtime.mjs` 使用 `lipo`/`file` 实际验证架构。

5. **`ffmpeg-static` 架构**
   - `smoke-desktop-runtime.mjs` 会同时检查 ffmpeg 的 Mach-O 架构；
   - 若 PR 的 arm64 CI 发现 `ffmpeg-static` 实际二进制不是 arm64，需评估替换为架构匹配的 macOS ffmpeg 分发方案；不要破坏 Windows 的现有 ffmpeg 路径。

6. **`latest-mac.yml` 误生成**
   - workflow 必须断言构建后不存在该文件；
   - 上传步骤必须只传两个 `.dmg`，不得使用整个 `release/` 目录上传。

7. **Windows 资产保护**
   - 上传前后都要通过 GitHub API 记录并比较 3 个原 Windows 资产的 `name`、`size`、`digest`；
   - 不得执行删除 Release 资产的操作；
   - `--clobber` 仅用于同名 DMG 重跑上传。

8. **构建耗时与资源**
   - 两个 runner 分别构建不同架构，避免交叉打包依赖问题；
   - 若出现内存或 EMFILE 问题，优先检查 `.next/standalone` 与 `desktop/runtime` 的复制数量，不要跳过 runtime 校验。

9. **真实 Mac 首次打开验证**
   - CI 可以验证签名、架构、运行时与 Bundle 元数据，但不能完全替代 Gatekeeper 图形界面测试；
   - 如需真机验证，应从 GitHub Release 下载 DMG，拖入“应用程序”，右键 → 打开，确认可正常启动并访问本地 Web 服务。

## 8. 提交与 Release 验收清单

### 8.1 提交前

- [ ] 补齐 `docs/desktop.md` 末尾换行；
- [ ] 确认 `electron-builder.yml` 仍保留 UTF-8 BOM；
- [ ] 确认 `.github/workflows/build-macos.yml` 已创建；
- [ ] 重新执行本地 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm desktop:prepare`、`node scripts/smoke-desktop-runtime.mjs`；
- [ ] 可选复跑 `pnpm exec electron-builder --win dir --x64 --config.directories.output=.tmp-win-verify`，确认 Windows 构建未回归；
- [ ] 使用显式文件列表 `git add`，禁止 `git add -A`；
- [ ] 检查 `git diff --cached --check` 与 diff，确保无 `.env`、token、密钥或无关文件。

建议暂存列表：

```powershell
git add package.json pnpm-lock.yaml `
  scripts/build-desktop-runtime.mjs `
  scripts/build-icons.mjs `
  scripts/smoke-desktop-runtime.mjs `
  electron-builder.yml `
  desktop/main.cjs `
  desktop/postgres-manager.cjs `
  desktop/updater.ts `
  desktop/updater.bundle.cjs `
  types/novaflow-updater.d.ts `
  "app/(workspace)/about/about-client.tsx" `
  .github/workflows/build-macos.yml `
  docs/desktop.md `
  docs/macos-dmg-build-handoff.md
```

### 8.2 CI 验收

- [ ] `x64` 在 `macos-15-intel` 构建成功；
- [ ] `arm64` 在 `macos-15` 构建成功；
- [ ] 两个 DMG 均通过 `hdiutil` 挂载；
- [ ] `.app` 的 `CFBundleIdentifier` 为 `studio.novaflow.desktop`；
- [ ] `.app` 的 `CFBundleShortVersionString` 为 `1.6.6`；
- [ ] `.app` 的 `LSMinimumSystemVersion` 为 `13.0`；
- [ ] `codesign --verify --deep --strict` 通过；
- [ ] `codesign --display --verbose=4` 显示 `Signature=adhoc`；
- [ ] 主程序与 Electron Framework 架构与目标一致；
- [ ] runtime 冒烟测试通过（PostgreSQL、迁移、Web `/api/health`、worker、sharp、ffmpeg/ffprobe、Mach-O 架构）；
- [ ] `release/latest-mac.yml` 不存在；
- [ ] 上传 artifact 只有两个 DMG；
- [ ] Release 中仅新增/更新两个 DMG；
- [ ] Windows 3 个资产的 `name`、`size`、`digest` 与上传前完全一致；
- [ ] Release 中不存在 `latest-mac.yml`。

### 8.3 最终交付信息

最终回复或交接记录需要包含：

1. 跨平台改动要点；
2. 本地验证结果（含 Windows directory 打包与 Docker build）；
3. GitHub Actions x64/arm64 构建、签名校验、runtime smoke 结果；
4. 两个 DMG 的名称、大小、SHA256；
5. 明确声明：**当前仅为 ad-hoc 签名，未使用 Apple Developer ID 证书，未通过 Apple 公证**；
6. Gatekeeper 首次打开说明：在“应用程序”中右键应用 → 打开，或在“系统设置 → 隐私与安全性”中允许；
7. commit hash、推送状态；
8. 不输出任何 token、密钥或 `.env` 内容。

## 9. 当前未完成项（接手起点）

- [ ] 创建 `.github/workflows/build-macos.yml`
- [ ] 补齐 `docs/desktop.md` 末尾换行
- [ ] 提交并推送跨平台改动
- [ ] 触发 `v1.6.6` macOS x64/arm64 CI 构建
- [ ] 修复首轮 CI 可能出现的问题并重新触发
- [ ] 上传 DMG 到 `v1.6.6` Release
- [ ] 验证 Windows 资产未变并记录两个 DMG 的大小与 SHA256

## 10. 接手后完成记录（2026-12-17）

本节记录接手完成后的实际结果；§9 的未勾选清单保留为接手时的起点。

### 10.1 提交与工作流（v1.6.6 初始交付）

- `e25508c` `ci: add macOS DMG build workflow`：新增 `.github/workflows/build-macos.yml`，配置 `mac.timestamp: "none"`，补齐 `docs/desktop.md` 末尾换行。
- `48fbd22` `ci: harden macOS release verification`：修正 macOS 源 trace 符号链接误报，增加 main 分支限制、runtime 内 Mach-O 逐个验签与架构检查、Windows 资产基线及全量非 DMG 资产不变校验。
- `7bb0bbe` `fix: canonicalize runtime path in desktop smoke test`：修复 macOS `mktemp` 的 `/var` 与 Node `require.resolve` 的 `/private/var` 前缀不一致导致的 smoke 误报。
- 以上提交均已推送到 `origin/main`；v1.6.6 的 DMG 由 `main@7bb0bbeb561d068d85699f990d87258f4476b688` 构建。
- 初轮构建期间 GitHub 托管 arm64 runner 触发容量限制，首轮 `Build arm64` 未分配 runner 被取消；对同一 run 的失败 job 执行 `gh run rerun --job` 后成功，x64 成功结果被复用。

### 10.2 真实 macOS CI 结果（v1.6.6 初始交付）

- Workflow run：[49851070738](https://github.com/jxy162/novaflow-studio/actions/runs/49851070738)（attempt 2），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- 两个架构均在真实 macOS runner 上完成：`pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm desktop:prepare`、DMG 构建、DMG 挂载/复制、Bundle 元数据校验、签名校验、Mach-O 架构校验、runtime smoke 测试。
- 签名：`identityName=-`、`identityHash=none`；应用 `Signature=adhoc`、`TeamIdentifier=not set`；x64 与 arm64 各校验了 133 个 runtime Mach-O 的 ad-hoc 签名与目标架构。
- 运行时：`ffmpeg`/`ffprobe`、嵌入式 PostgreSQL、迁移、sharp/libvips、Next.js `/api/health`、Worker 启动均通过 smoke 测试；`/api/health` 返回 `{"status":"ok"}`。
- Release 中没有 `latest-mac.yml`；构建、下载和上传后均有断言。

### 10.3 v1.6.6 Release 资产（已恢复原始 DMG）

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-1.6.6-x64.dmg` | 316126176 | `ad127cf9082d12100e8c457e0fbae7f578da8402885b17001386e79e44e00dbd` |
| `NovaFlow-Studio-1.6.6-arm64.dmg` | 284922462 | `25e6dc446f62519989692558f99f7ba8e70a2bd4d23fd5960178b380cf905f69` |

原 Windows 资产在上传前后的 `id`、`name`、`size`、`digest`、`updated_at` 全部一致，未被删除或替换：

| Windows 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `latest.yml` | 359 | `40f2095679177acc99925b60c4c4778811c3fc9e40b1a591b12bff320f2d881b` |
| `NovaFlow-Studio-Setup-1.6.6.exe` | 208841050 | `4a04b0104281852294aaf33b5484951befb4b54f02490435695a40e14300816b` |
| `NovaFlow-Studio-Setup-1.6.6.exe.blockmap` | 215495 | `1bb545c8abcdcdc9499c371c4221741287fb3e8941f1792e2892843911b67356` |

说明：`v1.6.6` tag 仍指向 `57a6e38650643399a2c8780020d69c5660db9d09`；Windows 资产来自原 tag 构建且未改动。UX 升级曾短暂使用 v1.6.6 重建，后发现属于新版本发布，已从 run 49851070738 的原始 `dmg-x64` / `dmg-arm64` artifacts 恢复 v1.6.6 DMG，并核对 SHA256 与初始资产一致。UX 升级改由 v1.6.7 发布（见 §11）。

### 10.4 本地回归（初轮）

- `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`（9 个测试文件、41 个测试）、`pnpm build`：通过。
- `pnpm desktop:prepare`、Windows x64 `smoke-desktop-runtime.mjs`、`electron-builder --win dir --x64` 打包及打包后 runtime smoke：通过。

### 10.5 验收声明与未验证项

- **当前仅为 ad-hoc 签名，未使用 Apple Developer ID 证书，未通过 Apple 公证。** 首次打开可能触发 Gatekeeper，需要在“应用程序”中右键应用 → 打开，或在“系统设置 → 隐私与安全性”中允许。
- CI 已在真实 macOS runner 上验证签名、架构、Bundle 元数据与 runtime smoke；但 CI 不能替代真机 Gatekeeper 图形界面和完整 Electron 应用窗口的人工首次打开验证，该项仍需在真实 Mac 上执行。

## 11. v1.6.7 UX 升级与修复发布记录（2026-12-17）

### 11.1 版本、提交与发布

- 新版本号：`1.6.7`；`package.json`、macOS workflow 的 `VERSION`/`release_tag`、README 与 `docs/release-notes-v1.6.7.md` 已同步更新。
- `f54a676` `feat: overhaul studio node editing experience`：节点端口自定义、平滑曲线、剪辑时间轴、节点旁浮窗、聚焦编辑视图、拟物 3D 内嵌运镜与轨迹回放。
- `6669932` `fix: align timeline clips with multi-video outputs`：多视频输出的时间轴 1:N 映射、额外输入类型约束、连接类型与单连接输入校验。
- `3e64b01` `chore(release): prepare v1.6.7`：版本号升级、macOS workflow 泛化（不再硬编码旧 Windows 基线 digest）、README 与发布说明。
- Tag：`v1.6.7` → `3e64b01b6b25b3acf996f4c52ee959aff1eba0f0`；Release ID：`485321757`，标题 `NovaFlow Studio v1.6.7`，最新正式版本（非 draft、非 prerelease）。
- `v1.6.6` 保持原 tag 与原始资产不变；v1.6.7 的 DMG 由 `main@3e64b01` 构建。

### 11.2 最终构建与 CI

- macOS Workflow run：[49881360738](https://github.com/jxy162/novaflow-studio/actions/runs/49881360738)（attempt 1），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- CI run：[49880458232](https://github.com/jxy162/novaflow-studio/actions/runs/49880458232)（head `3e64b01`），`verify` 与 `docker` 均成功。
- x64 与 arm64 均通过：`identityName=-`、`Signature=adhoc`、`TeamIdentifier=not set`、各 133 个嵌套 runtime Mach-O 验签与架构校验、Bundle 元数据、runtime smoke、上传前后 Release 校验；Release 中无 `latest-mac.yml`。

### 11.3 v1.6.7 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.6.7.exe` | 202648872 | `2bd3ee1972f2eddcedc8e2ecf794e5861c6b9d0509b3075f14e69ebe64c7fd74` |
| `NovaFlow-Studio-Setup-1.6.7.exe.blockmap` | 211777 | `5c79b97b36fc24e16e245030b55885b23f34d4001f418f253d83697c64a67434` |
| `latest.yml` | 359 | `4cac796e7cb49d15c345f94fba10c5df923ee8fe96c8322d7afdbeef3d39bcd9` |
| `NovaFlow-Studio-1.6.7-x64.dmg` | 316203808 | `ac5896e3543ab15b3b0c272261d7e7cb997482e43717e0ff90a53658c22dde1f` |
| `NovaFlow-Studio-1.6.7-arm64.dmg` | 285024132 | `9bfe50e9b12ca4c78317b2d74606ad97c82477028594d7fcf750ff8cb6885117` |

### 11.4 本地回归与测试

- `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`（11 个测试文件、73 个测试）、`pnpm build`：通过。
- Docker：默认 `novaflow` 栈执行 `docker compose up -d --build`，`db`/`web`/`worker` 均 healthy，迁移成功，`/api/health` 返回 `status=ok`，web 内 package version 为 `1.6.7`；测试用户与临时工作流已清理，未保留额外测试栈。
- Windows：`pnpm desktop:dist` 成功构建 v1.6.7 NSIS 安装包及其 blockmap/latest.yml；`release/win-unpacked` runtime smoke 通过；实际启动打包应用，窗口标题“概览 · NovaFlow Studio”，`/api/health` ok、`/login` HTTP 200，关闭后本地服务停止。其产物与 Release v1.6.7 中 Windows 资产 SHA256 一致。
- 无头 Edge 验证：Bezier 连线、端口增减与刷新持久化、节点旁 18px 间距浮窗、聚焦放大居中及背景变暗、时间轴拖拽修剪/变速/静音/重排/刷新持久化、多视频输出的 3 段时间轴展开及禁用跨组重排、节点内嵌 3D 与轨迹播放均通过，页面无运行时错误。

## 12. v1.6.8 本地存储位置配置与迁移发布记录（2026-12-17）

### 12.1 版本、提交与发布

- 新版本号：`1.6.8`；`package.json`、macOS workflow 的 `VERSION`/`release_tag`、README 与 `docs/release-notes-v1.6.8.md` 已同步更新。
- `3d1aaa4` `feat: add configurable local desktop storage with migration`：桌面版「本地存储」设置（资产库内容保存位置 / 工作流保存位置）、Electron 文件夹选择桥接、复制校验/回滚/清理迁移、Worker 启动时刷新存储设置与 Web 隔离。
- `27183f8` `fix: harden local storage migration safety`：旧重叠目录拒绝、跨 Web/Worker 的数据库迁移锁与写入互斥、回滚只清理本次创建内容、源文件指纹校验、legacy NULL 根校验、禁用桌面版旧 PATCH 与测试扩展。
- Tag：`v1.6.8` → `27183f83c4200acf061c967605273d3bcd541e50`；Release ID：`485910928`，标题 `NovaFlow Studio v1.6.8`，最新正式版本（非 draft、非 prerelease）。
- `v1.6.7` 与 `v1.6.6` 的既有 Release 资产保持不变。

### 12.2 最终构建与 CI

- CI run：[49988694526](https://github.com/jxy162/novaflow-studio/actions/runs/49988694526)（head `27183f8`），`verify` 与 `docker` 均成功；前序功能提交 `3d1aaa4` 的 CI `49986674815` 亦成功。
- macOS Workflow run：[49989426988](https://github.com/jxy162/novaflow-studio/actions/runs/49989426988)（attempt 1），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- x64 与 arm64 均通过：`identityName=-`、`Signature=adhoc`、`TeamIdentifier=not set`、各 133 个嵌套 runtime Mach-O 验签与架构校验、Bundle 元数据、runtime smoke、上传前后 Release 校验；Release 中无 `latest-mac.yml`。

### 12.3 v1.6.8 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.6.8.exe` | 202699117 | `dd96e614067c2c926baade36eebd3d97de67ee160518276ad24dfc0ebdf58342` |
| `NovaFlow-Studio-Setup-1.6.8.exe.blockmap` | 211863 | `204b730446a069b3d7cf1c94abb95e8502bfae401d70676b93112620f8592d3d` |
| `latest.yml` | 359 | `c5b4945f30fc856fe9cefd86486b16cef38da9cdc91ec87a7290fa73220f43e5` |
| `NovaFlow-Studio-1.6.8-x64.dmg` | 316224107 | `5ba56b0a48f4b886b83fa4a6e3062c9df34aba81f1b237804fea7bd530a4ca15` |
| `NovaFlow-Studio-1.6.8-arm64.dmg` | 285102068 | `66af15c3751f7ed921447e5edf139fb94586ec8ab6e736607e1a75831595b47d` |

### 12.4 本地回归与测试

- `pnpm typecheck`、`pnpm test`（12 个测试文件、88 个测试；其中 `storage-migration.test.ts` 15 个）、`pnpm build`：通过。
- Docker：默认 `novaflow` 栈 `docker compose up -d --build` 后 `db`/`web`/`worker` 均 healthy，`/api/health` 正常。Web 端 `/settings/storage` 仍为原「存储设置」页面，原 `GET`/同值 `PATCH /api/settings/storage` 返回 200 且行为未变；新增 `/api/desktop/storage` 与 `/api/desktop/storage/migrate` 在 Web 模式返回 404。
- Windows：`pnpm desktop:dist` 成功构建 `NovaFlow-Studio-Setup-1.6.8.exe` 及 blockmap/latest.yml；`release/win-unpacked` runtime smoke 通过；打包应用实际启动并完成界面迁移测试（临时 userData，导入资产 + 工作流快照 + 生成内容，迁移至自定义目录，验证文件可读、DB 路径、旧文件清理与非空目标 400），全部通过。
- 并发互斥测试：128 MB 文件迁移期间并发触发第二次迁移与图片导入，分别返回 409，首个迁移成功；第二个目标目录未被创建，资产、工作流与设置保持一致。
- 迁移安全测试：旧目录重叠布局拒绝、非空目标拒绝、回滚保留外部文件、`EEXIST` 不删除外部文件、源文件变化警告、legacy NULL 根映射/拒绝均有单元测试覆盖。

## 13. v1.7.0 Agent 能力（本地 MCP + Web LangChain AI 助手）发布记录（2026-12-17）

### 13.1 版本、提交与发布

- 新版本号：`1.7.0`；`package.json`、macOS workflow 的 `VERSION`/`release_tag`、README、`docs/agent.md` 与 `docs/release-notes-v1.7.0.md` 已同步更新。
- `d3a99e1` `feat: add local MCP server and LangChain workflow agent`：共享 Agent 服务层（工作流 ops/版本乐观锁、素材/多模态检查、运行服务、18 工具注册表）、桌面版 MCP（Streamable HTTP、旧版 SSE、stdio 桥、Token 设置与 UI）、Web LLM 多服务配置（AES-256-GCM 密钥）、LangChain.js 方案生成（只读工具隔离、2–3 方案、多模态附件、对话持久化）与 Studio AI 助手面板（用户选择后应用、撤销与保存）。
- `81906b5` `chore: add agent database migration`：补交 `db/0005_agent.sql`（LLM 配置、会话、消息、方案表）。
- Tag：`v1.7.0` → `81906b5656a4ac974023e4939cdea81103e04659`；Release ID：`486338538`，标题 `NovaFlow Studio v1.7.0`，最新正式版本（非 draft、非 prerelease）。
- `v1.6.8`、`v1.6.7` 与 `v1.6.6` 的既有 Release 资产保持不变。

### 13.2 最终构建与 CI

- CI run：[50052288485](https://github.com/jxy162/novaflow-studio/actions/runs/50052288485)（head `81906b5`），`verify` 与 `docker` 均成功；前序功能提交 `d3a99e1` 的 CI `50052261600` 亦成功。
- macOS Workflow run：[50053435567](https://github.com/jxy162/novaflow-studio/actions/runs/50053435567)（attempt 1），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- x64 与 arm64 均通过：`identityName=-`、`Signature=adhoc`、`TeamIdentifier=not set`、嵌套 runtime Mach-O 验签与架构校验、Bundle 元数据、runtime smoke、上传前后 Release 校验；Release 中无 `latest-mac.yml`。Windows 三个资产在上传前后 `name`、`size`、`digest` 均未变化。

### 13.3 v1.7.0 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.7.0.exe` | 203751704 | `03f48889be740b8561c9c350ce07502f97075e72b8ac6ca11a0e42d07780669d` |
| `NovaFlow-Studio-Setup-1.7.0.exe.blockmap` | 212612 | `1bc5b7f222d2d0069726e6c1f6b422e0e8ce17d500e5e3867e9019db9694c871` |
| `latest.yml` | 359 | `3fef4019f72147e01b401b1d71e831a05efa861d86d0c5029172d4478bd85822` |
| `NovaFlow-Studio-1.7.0-x64.dmg` | 317439765 | `be5f602adbf818be64796707468311d57b09ef256af71edfd0498809a4ef7645` |
| `NovaFlow-Studio-1.7.0-arm64.dmg` | 286286829 | `fe353db605372767bcad1a3790e298e9cb249bc9f0cc96c5a7cb2597fce1b94d` |

### 13.4 本地回归与测试

- `pnpm typecheck`、`pnpm test`（19 个测试文件、182 个测试）、`pnpm build`：通过。
- Docker：默认 `novaflow` 栈 `docker compose up -d --build` 后 `db`/`web`/`worker` 均 healthy，迁移（含 `0005_agent.sql`）成功，web 内 package version 为 `1.7.0`，`/api/health` 正常。Web 端 `/settings/agent` 返回 200 且展示 AI 助手配置；`/api/agent/llm-profiles`、`/api/agent/availability` 正常（临时 Profile 创建/删除、密钥不回传）；`/settings/mcp` 在 Web 重定向到 `/settings/agent`，`/api/mcp`、`/api/mcp/sse`、`/api/desktop/mcp` 均返回 404。
- Windows：`pnpm desktop:dist` 成功构建 `NovaFlow-Studio-Setup-1.7.0.exe` 及 blockmap/latest.yml；`release/win-unpacked` runtime smoke 通过。产物 SHA256 与 Release v1.7.0 中 Windows 资产一致。
- 打包应用 MCP E2E（临时 userData，实际启动 `release/win-unpacked/NovaFlow Studio.exe`）：Streamable HTTP、旧版 SSE（仅 query token）与 stdio（Electron exe + `ELECTRON_RUN_AS_NODE=1` + `resources/runtime/mcp/stdio.cjs`）三种传输均列出 18 工具并调用成功；经 MCP 导入本地图片 → `inspect_asset` 返回 image 内容块与 localPath → 创建/补丁工作流（图片输入 → 输出，2 节点/1 连接）→ 校验 → `start_run` → `wait_for_run` 成功 → `get_run` 输出包含导入资产 → `list_runs`/资源读取 → 未授权 401；沿同一路径的 SSE 与 stdio 调用也通过。
- 打包应用 Agent UI E2E（CDP）：`/settings/agent` 展示并验证密钥不回传；`/settings/mcp` 页面开启 MCP 并展示 Streamable HTTP/SSE/stdio 配置；Studio 打开 AI 助手面板，显示已配置模型、快捷提示、需求输入、关联素材按钮且提交可用。
- 打包应用 Web Agent E2E（本地 mock OpenAI-compatible 服务，故意不请求真实模型）：管理员创建 OpenAI 兼容 Profile → Studio 输入需求 → LangChain 实际调用 `/v1/chat/completions`（读取工具 10 个 + `extract-agent-proposal`，工具白名单正确）→ 面板显示 2 套方案 → 点击「应用此方案」→ 画布更新为方案 graph（3 节点/2 连接）并保存为 version 2 → 方案状态 `applied`，对话含 2 条消息与 2 个方案持久化，密钥未出现在会话/响应中。
- 开发模式（未打包 Electron）已先行完成同样 MCP E2E（18 工具通过）与 Web Agent E2E；打包流程实测覆盖了 runtime 中 LangChain/MCP 依赖与构建脚本。
- 已知边界：Web 助手当前一次请求返回完整方案（不逐 token 流式）；macOS 构建仍为 ad-hoc 签名（非 Developer ID、未公证）。

## 14. v1.7.1 LLM 自定义端点修复与多模态补强发布记录（2026-12-17）

### 14.1 版本、提交与发布

- 新版本号：`1.7.1`；`package.json`、macOS workflow 的 `VERSION`/`release_tag`、README、`docs/agent.md` 与 `docs/release-notes-v1.7.1.md` 已同步更新。
- `84f7a75` `fix: honor custom Anthropic and Google LLM endpoints`：Anthropic 将配置的 Base URL 传入 `ChatAnthropic({ anthropicApiUrl })`，Google 传入 `ChatGoogleGenerativeAI({ baseUrl })`；此前设置页字段对这两类 Provider 被忽略。新增 `tests/agent-llm.test.ts`（6 个用例）覆盖四类 Provider 构造、自定义端点、Temperature 钳制、视觉/音频默认值与 Ollama 默认地址。
- 另补充目标复核 E2E（未进仓库，临时 userData）：在打包应用上验证 Web Agent 真实图片资产 + WAV 音频资产的 `image_url` / `input_audio` 多模态请求、只读工具白名单；MCP 音频内容块与元数据、视频抽帧、失败运行 `start_run → wait_for_run` 可读错误与运行事件。
- Tag：`v1.7.1` → `84f7a75bc6abd99983c078a0bf38cd631f697c35`；Release ID：`486374292`，标题 `NovaFlow Studio v1.7.1`，最新正式版本（非 draft、非 prerelease）。
- `v1.7.0`、`v1.6.8` 等既有 Release 资产保持不变。

### 14.2 最终构建与 CI

- CI run：[50057416031](https://github.com/jxy162/novaflow-studio/actions/runs/50057416031)（head `84f7a75`），`verify` 与 `docker` 均成功。
- macOS Workflow run：[50058494053](https://github.com/jxy162/novaflow-studio/actions/runs/50058494053)（attempt 1），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- x64 与 arm64 均通过运行时 Mach-O 验签/架构校验、Bundle 元数据、runtime smoke 与上传前后 Release 校验；Windows 三个资产在上传前后 `name`、`size`、`digest` 未变；Release 无 `latest-mac.yml`。

### 14.3 v1.7.1 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.7.1.exe` | 203751754 | `64d7207a58ad2f148173da3e2b6f85376f37db03c645063a415b1933a1a22ee9` |
| `NovaFlow-Studio-Setup-1.7.1.exe.blockmap` | 212517 | `9eefd19fc4a8a0c10ec39796ab24e58dbecfbf94091f9447e8944b4b1fe8d320` |
| `latest.yml` | 359 | `8165a845c30e6be31da51b2cb1c695450dd049f78148bdd40e1e6298679c8005` |
| `NovaFlow-Studio-1.7.1-x64.dmg` | 317440709 | `1be13cfafc5e703cb289acabd73edac6ccb2d5f935e586193a4d475fbe797da1` |
| `NovaFlow-Studio-1.7.1-arm64.dmg` | 286287213 | `f23c36448db1ce04bf41aba60f9f27e763b2180b1002d7619553ab5a36f36b7b` |

### 14.4 本地回归与测试

- `pnpm typecheck`、`pnpm test`（20 个测试文件、188 个测试）、`pnpm build`：通过。
- Windows：`pnpm desktop:dist` 成功构建 `NovaFlow-Studio-Setup-1.7.1.exe` 及 blockmap/latest.yml；runtime smoke 通过；在 `release/win-unpacked` 实际启动 v1.7.1 并复跑目标复核 E2E，全部通过：
  - Web Agent 多模态请求实际包含 `image_url`（真实导入 PNG 资产）与 `input_audio`（真实上传 WAV 资产）；工具仅为 10 个只读工具 + `extract-agent-proposal`；2 方案生成并持久化。
  - MCP `inspect_asset` 音频内容块含时长 0.6s / 采样率 8000 / 单声道；1s 视频导入后抽帧返回 2 个 image 内容块（160×90）。
  - 失败运行诊断：`wait_for_run` 返回 `status=failed`、错误「图片输入节点尚未选择素材或填写 URL」、6 条事件；`get_run` 可读取。
- Docker：默认 `novaflow` 栈重建为 `1.7.1`，`db`/`web`/`worker` 健康，`/api/health` 正常；Web 端 MCP 入口 `/api/mcp` 与 `/api/desktop/mcp` 仍返回 404。
- `pnpm desktop:prepare` 在本地 Windows 上重新生成 runtime（含 MCP stdio bundle）并包含在 v1.7.1 安装包/解包目录中。

## 15. v1.8.0 Studio 画布性能优化发布记录（2026-12-19）

### 15.1 版本、提交与发布

- 新版本号：`1.8.0`；`package.json`、macOS workflow 的 `VERSION`/`release_tag`、README 版本行、`docs/performance.md` 与 `docs/release-notes-v1.8.0.md` 已同步更新。
- `0ba4646` `perf: optimize studio canvas rendering and node editing`：
  - viewport 订阅隔离到 `FloatingNodePanelFrame`，平移/缩放不再重渲染整个 Studio；
  - 拆分稳定动作 Context 与时间轴 Context，节点/时间轴/3D 预演/节点面板/MiniMap memo；
  - `components/studio/timeline-derived.ts` 重写索引化时间轴派生并加入依赖签名缓存；
  - 撤销/重做历史快照使用不可变数组切片替代逐次 `structuredClone`；
  - 3D 运镜预览按需单帧渲染、可见性懒挂载/卸载、轨迹重建 45ms 去抖；
  - 修复拖动节点后未标记 dirty、位置不自动保存的问题；
  - 新增 `scripts/studio-perf-bench.mjs`、`tests/studio-timeline-derived.test.ts` 与 `docs/performance.md`。
- Tag：`v1.8.0` → `0ba46465c07e6f69b453351bda1026ee9cd4d084`；Release ID：`488813374`，标题 `NovaFlow Studio v1.8.0`，最新正式版本（非 draft、非 prerelease）。
- `v1.7.1`、`v1.7.0`、`v1.6.8` 等既有 Release 资产保持不变。

### 15.2 最终构建与 CI

- CI run：[50449633373](https://github.com/jxy162/novaflow-studio/actions/runs/50449633373)（head `0ba4646`），`verify` 与 `docker` 均成功。
- macOS Workflow run：[50450249390](https://github.com/jxy162/novaflow-studio/actions/runs/50450249390)（attempt 1），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- x64 与 arm64 均通过 runtime Mach-O 验签/架构校验、Bundle 元数据、runtime smoke 与上传前后 Release 校验；Windows 三个资产在上传前后 `name`、`size`、`digest` 未变；Release 无 `latest-mac.yml`。

### 15.3 v1.8.0 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.8.0.exe` | 203753494 | `54632d1b5d2a5e2a3a678411035aa2d14e5d2fad63cfaf298013a44340550929` |
| `NovaFlow-Studio-Setup-1.8.0.exe.blockmap` | 212743 | `b22a0c8ae9fbec6682bcfac7bed2d80c3e4fdc58858f52185327499e099cf8eb` |
| `latest.yml` | 359 | `35fdba24828fd53c2fcbd58b63fc210ebc04e22df834d828afea2e2ffe2d67a5` |
| `NovaFlow-Studio-1.8.0-x64.dmg` | 317451196 | `56ebe218d996cf8cd9f50cc9e539dda1da2dc43f9cc7c72067839dedf4ad7d9c` |
| `NovaFlow-Studio-1.8.0-arm64.dmg` | 286295448 | `61c8dfaab9f03995ffedcfd6b2abd51908a7e1899cbe0c4a158757750f4e06eb` |

### 15.4 本地回归、性能基准与测试

- `pnpm typecheck`、`pnpm test`（21 个测试文件、192 个测试）、`pnpm build`、`pnpm desktop:prepare`、`pnpm desktop:dist`：通过。
- Windows：成功构建 `NovaFlow-Studio-Setup-1.8.0.exe` 及 blockmap/latest.yml；`release/win-unpacked` runtime smoke 通过；产物与 Release 资产 SHA256 一致。
- 打包 v1.8.0 性能基准（144 节点/102 连接，含 6 相机/6 剪辑/6 拼接；见 `docs/performance.md` 与 `scripts/studio-perf-bench.mjs`）：
  - 初始渲染 617ms（v1.7.1 基线约 5.2–7.4s）；2s 空闲 TaskDuration 78ms（基线约 2038–2067ms）；
  - 40 次真实滚轮平移/缩放：平均帧间隔 9.0ms、p95 8.5ms、TaskDuration 309ms（基线 17–25ms / 2909–3260ms）；
  - 提示词连续输入 40 字符：平均 16.69ms、p95 19.9ms、最大 20.1ms、>50ms 次数 0（基线 56–70ms / 40 次 >50ms）；
  - 空闲堆内存 47MB（基线 101–116MB）；可见相机紧凑预览 2 个 canvas，其余 4 个离屏占位。
- 300 节点/200 连接扩展基准（dev runtime）：初始渲染 1495ms、平移平均帧间隔 8.69ms、提示词输入平均 17.46ms/p95 24.3ms、无 >50ms 输入。
- 打包 v1.8.0 相机回归：紧凑预览 canvas 217×149；完整舞台 canvas 挂载；播放/暂停、机位视图切换、OrbitControls 拖拽（截图变化）均通过；相机名称输入平均 14.0ms/p95 16.7ms，时长输入平均 18.0ms/p95 25.9ms，无 >50ms 输入。
- 打包 v1.8.0 Studio 功能回归（真实 Electron/CDP）：提示词输入 → 自动保存落库（version 2）；撤销/重做正确恢复并持久化（version 3/4）；节点面板新增图片输入节点并切换检查器（version 5）；拖动新节点后位置写入（version 6）；无运行时异常。
- Docker：默认 `novaflow` 栈重建为 `1.8.0`，`db`/`web`/`worker` 健康，`/api/health` 正常，Web 端 `/api/mcp` 与 `/api/desktop/mcp` 仍返回 404。

## 16. v1.9.0 剪辑/运镜编辑空间、工作流分享与自定义批量添加节点发布记录（2026-12-19）

### 16.1 版本、提交与发布

- 新版本号：`1.9.0`；`package.json`、macOS workflow 的 `VERSION`/`release_tag`、README、`docs/editor-ux.md`、`docs/workflow-sharing.md` 与 `docs/release-notes-v1.9.0.md` 已同步更新。
- `76c8571` `feat: expand timeline/camera editors and add workflow sharing + custom batch nodes`：
  - 剪辑/拼接节点检查器 980px 宽 + 全屏编辑（1226×842），运镜节点 820px 宽 + 全屏编辑；时间线置顶、轨道 72px、修剪手柄 14px、100%–600% 时间线缩放与横向滚动；修复宽面板下检查器未铺满宽度及全屏 Esc 被 React Flow 提前清空选区的问题；
  - 工作流分享格式 `novaflow.workflow` v1（素材只带元数据清单）：`lib/workflow-sharing.ts`、导出/导入 API、导入对话框（文件/拖拽/粘贴、预览、错误详情、旧版兼容、缺失素材 warning）、Studio 与 Projects 入口；
  - 自定义批量添加节点对话框（11 类动态读取、数量 1–50/总计 200、每类初始内容、网格排布、历史/选中/自动保存）；
  - 新增 `tests/workflow-sharing.test.ts`（23）、`tests/workflow-share-routes.test.ts`（16）、`tests/workflow-service-sharing.test.ts`（2）、`tests/studio-batch-nodes.test.ts`（34）。
- Tag：`v1.9.0` → `76c8571308583d0dc83ee4f25cab4d6558849ff3`；Release ID：`488961755`，标题 `NovaFlow Studio v1.9.0`，最新正式版本（非 draft、非 prerelease）。
- `v1.8.0` 及更早 Release 资产保持不变。

### 16.2 最终构建与 CI

- CI run：[50472048831](https://github.com/jxy162/novaflow-studio/actions/runs/50472048831)（head `76c8571`），`verify` 与 `docker` 均成功。
- macOS Workflow run：[50472652328](https://github.com/jxy162/novaflow-studio/actions/runs/50472652328)（attempt 1），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- x64 与 arm64 均通过 runtime Mach-O 验签/架构校验、Bundle 元数据、runtime smoke 与上传前后 Release 校验；Windows 三个资产在上传前后 `name`、`size`、`digest` 未变；Release 无 `latest-mac.yml`。

### 16.3 v1.9.0 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.9.0.exe` | 203829828 | `1dcd67825269f639c356474e4e439477365943e27047044b4d0dc7eb4fe349a6` |
| `NovaFlow-Studio-Setup-1.9.0.exe.blockmap` | 212852 | `7176e4de07d8958ece7ef7289ad06137aa5c3b47e35386a73a98de8998bcf7c8` |
| `latest.yml` | 359 | `f118830797685e13a1e7de3fe752329318a513930405d0d11c7b44cef72d5d68` |
| `NovaFlow-Studio-1.9.0-x64.dmg` | 317540752 | `c9d906803a7d6661f894b838730f5aa3d56c70d3ca87cccebf5026b8fbeab771` |
| `NovaFlow-Studio-1.9.0-arm64.dmg` | 286360778 | `6d5ab5c3f9ed4aadee1a3da45dfe7d6c1b26ee8fdcb69d2d040091e211c1abdc` |

### 16.4 本地回归、UX E2E 与性能基准

- `pnpm typecheck`、`pnpm test`（**25 个测试文件、267 个测试**）、`pnpm build`、`pnpm desktop:prepare`、`pnpm desktop:dist`：通过。
- Windows：成功构建 `NovaFlow-Studio-Setup-1.9.0.exe` 及 blockmap/latest.yml；`release/win-unpacked` runtime smoke 通过；产物 SHA256 与 Release 资产一致。
- 打包 v1.9.0 **编辑体验 E2E**（真实 Electron + CDP，主画布 1250×866）：
  - 剪辑节点默认检查器 980×834，时间线轨道 72px；放大 250% 内容宽 2278px（容器 911px）并可横向滚动；重置回 100%；
  - 真实指针拖动修剪：片段时间 5.000s → 4.526s；键盘微调入点 0 → 0.1s；均自动保存落库；
  - 剪辑全屏编辑 1226×842；Esc 收起回 980px 宽面板；
  - 运镜节点默认 820×834，舞台画布 775×485；全屏 1226×842，舞台画布 1181×738；Esc 收起、再次 Esc 关闭；
  - 无运行时异常。
- 打包 v1.9.0 **分享 / 批量添加 E2E**：
  - API 导出 200（`format=novaflow.workflow`，版本 1，节点 3/连接 2，Content-Disposition 正确）；API 导入 201 创建新 ID；旧版 `{name,version,graph}` 导入 201；非法 formatVersion → 400 详情；缺失素材 → 201 + warning；
  - Studio 导出按钮下载 `.novaflow.json`（3 节点）；Studio 导入对话框粘贴 JSON → 预览 → 改名为「Studio 导入 E2E」→ 跳转新工作流；非法 JSON 显示可读错误且不显示预览；
  - 批量添加对话框动态显示 11 类（22 个 card/button testid）；选择 3 个文本提示（前缀「分镜」+ 初始内容）+ 2 个视频生成，一次加入 5 个节点、标签「分镜 1/2/3」与内容均正确写入并自动保存；
  - Projects 页导入按钮打开对话框；列表视图显示 5 个导出按钮；
  - 无运行时异常。
- 打包 v1.9.0 **性能基准**（144 节点/102 连接）：初始渲染 **549ms**、2s 空闲 TaskDuration **71ms**、40 次真实平移/缩放 TaskDuration **183ms**（平均帧间隔 8.76ms / p95 8.5ms）、提示词输入 40 字符平均 **16.8ms** / p95 **19.1ms**、无 >50ms 输入、空闲堆内存 **36MB**；相对 v1.8.0 无回退。
- Docker：默认 `novaflow` 栈重建为 `1.9.0`，`db`/`web`/`worker` 健康，`/api/health` 正常；`/api/mcp`、`/api/desktop/mcp` 仍 404；Web 端（非桌面）API 导出/导入 E2E 通过（导出 200、导入 201 且新 ID/3 节点，临时工作流随后删除）。
- 文档：`docs/editor-ux.md`（编辑器空间/时间线/批量添加/验证数据）、`docs/workflow-sharing.md`（分享格式/API/限制/安全）、`docs/release-notes-v1.9.0.md`。

## 17. v1.10.0 全屏剪辑工作台、拖拽遮挡修复与音轨对齐发布记录（2026-12-19）

### 17.1 版本、提交与发布

- 新版本号：`1.10.0`；`package.json`、`.github/workflows/build-macos.yml`（`VERSION` / `release_tag`）、README、`docs/editor-ux.md`、`docs/video-workbench.md` 与 `docs/release-notes-v1.10.0.md` 已同步更新。
- `b1b81a40b14c588578c2e11e2495677cb319f096` `feat: add full-screen video workbench and fix studio drag occlusion`：
  - 新增独立整页剪辑工作台 `/studio/[id]/edit/[nodeId]`（`components/studio/video-edit-workbench.tsx`、`video-edit-timeline.tsx`、`lib/video-workbench.ts`、`app/studio/[id]/edit/[nodeId]/page.tsx`）：项目媒体池、真实视频预览、播放/暂停/逐帧/循环/静音、V1/A1/A2 多轨、拖动排序、修剪/入出点/播放头分割/复制/删除/添加媒体、变速/音量/静音、转场、音轨/音乐、导出设置、撤销/重做、自动保存/冲突提示/只读、完成返回恢复节点；
  - 时间线显式片段 `{id, sourceIndex, trimStart, trimEnd, speed, volume, muted}`：同源可拆分/复制/重放/省略，旧版位置映射兼容；`resolveClipSourceIndices()` 由界面与 Worker 共用，Worker 对重复源逐段 `-i`；
  - 正常模式剪辑/拼接/运镜检查器恢复 400×720；节点拖动时检查器从 DOM 隐藏并在落点后重新避让；检查器按节点 key 重置；Delete/Backspace 在检查器、内嵌时间线、3D 预览与画布控件内被拦截；
  - 修复初始 `fitView` 只量到部分节点的时序问题（节点内部测量延后 + 初次测量完成后再次 fit），`minZoom` 0.05；修复检查器头部挤压；窄屏半高底部浮层；紧凑剪辑预览可拖动；JSON 编辑器聚焦期间不被外部值重写；
  - 运镜「全屏编辑」改为整屏固定面板（1466×924 下 1442×900、舞台 1397×873），进入时退出聚焦；Esc 在输入控件内也先收起全屏并失焦，再按 Esc 关闭；
  - Worker 音轨与转场同计划：`concat` 原声按边界 overlap 做 `acrossfade`，`mix` 按片段起点 `adelay`，`first` 补齐静音，响度/淡入淡出后再裁到 `outputDuration`，修复转场下音频比画面长导致的容器时长偏差。
- `215e48f21b3974c9c3a24048948041a3438df772` `fix: align transition audio modes and harden workbench`：修复 `first` 模式创建未使用 a1..a3 音频输出导致 ffmpeg 未连接输出错误；只构建该模式实际消费的 a0，`concat`/`mix`/`first` 均实测成功；同步更新 handoff 与发布验证记录。
- Tag：`v1.10.0` → `215e48f21b3974c9c3a24048948041a3438df772`；Release ID：`489147246`，标题 `NovaFlow Studio v1.10.0`，最新正式版本（非 draft、非 prerelease）。
- `v1.9.0` 及更早 Release 资产保持不变。

### 17.2 最终构建与 CI

- CI run：[50497922530](https://github.com/jxy162/novaflow-studio/actions/runs/50497922530)（head `b1b81a4`）与 [50498827792](https://github.com/jxy162/novaflow-studio/actions/runs/50498827792)（head `215e48f`）：`verify` 与 `docker` 均成功。
- macOS Workflow run：[50499908033](https://github.com/jxy162/novaflow-studio/actions/runs/50499908033)（head `215e48f`，dispatch `release_tag=v1.10.0`，attempt 1）：`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功；x64/arm64 均通过 runtime Mach-O 验签/架构校验、Bundle 元数据、runtime smoke 与上传前后 Release 校验，Windows 三个资产在上传前后 `name`/`size`/`digest` 未变，Release 无 `latest-mac.yml`。此前 `50498850759` 两个构建 job 成功，但上传步骤因发布验证期间 Windows 资产正被替换而在快照步骤失败；`50498398736` 因 tag 前移到 `215e48f` 已取消。
- Windows 本地构建：Next build 首次在 dev server/Electron 并行运行时 typecheck 堆内存不足；停止 dev 进程后以 `NODE_OPTIONS=--max-old-space-size=4096` 成功。Electron 默认下载在 GitHub 连接上停滞，最终用 `pnpm exec electron-builder --win nsis --config.electronDist=node_modules/electron/dist` 从本地同版本 Electron 45.7.0 分发打包（与默认下载内容一致）。
- `scripts/smoke-desktop-runtime.mjs` 通过；最终 `release/win-unpacked` 启动健康，打包内 Worker 实际执行显式分段/转场/原声工作流成功。

### 17.3 v1.10.0 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.10.0.exe` | 203998636 | `42112b5ae3a77d8dd84d79dbc0e4fe1f32c58d18d5b3308d39f895259c0a5b9e` |
| `NovaFlow-Studio-Setup-1.10.0.exe.blockmap` | 212841 | `01af1f1b9155b544963f8f392c871b17cf66097c8a03b8df88ca7cbfea533c50` |
| `latest.yml` | 362 | `adf9dc5c0689f3e7d21b0b316612a75ee8dc9e2d87bb91ef2878cef62a0df6e2` |
| `NovaFlow-Studio-1.10.0-x64.dmg` | 317614887 | `44cb085ab48117f95004fd96c93c39da409b254e65941643c2eae74304889dff` |
| `NovaFlow-Studio-1.10.0-arm64.dmg` | 286460514 | `4740f48357e15f5cb541db1b5b733e5469310d6c1791b177568126b548479be3` |

### 17.4 本地回归、UX E2E、Worker 集成与性能

- `pnpm typecheck`、`pnpm test`（**26 个测试文件、296 个测试**）、`pnpm build`、`pnpm desktop:prepare`、Windows NSIS 打包通过；新增 `tests/video-workbench.test.ts` 22 个，`tests/timeline.test.ts` +4，`tests/studio-timeline-derived.test.ts` +3。
- 打包 v1.10.0 **Studio 拖拽/检查器 E2E**（真实 Electron + CDP；4 节点工作流；1466×924 视口）：
  - 正常剪辑检查器 400×720；头部两行布局，标题/ID 与按钮无重叠；fitView `scale(1)` 全部入镜；
  - 拖动选中节点：开始拖动后 `[role=dialog]` 从 DOM 消失，节点 x=727→827；松手后检查器出现在节点左侧 x=409、宽 400（右缘 809，与节点左缘 827 留 18px），不相交；新节点位置落库（version 递增）；
  - 在检查器时间线内按 Delete、Backspace：节点数 4、编辑节点及连线保留；
  - 14 节点纵长工作流（真实桌面资料）初始 fit `scale(0.264)`，全部节点完整入镜；缩放按钮正常；
  - 运镜节点：正常 400×720、舞台 355×222；全屏面板 1442×900、3D 舞台 1397×873；输入框聚焦时 Esc → 收起 400×720、`activeElement=BODY`、遮罩消失；再 Esc → 对话框关闭、选区清空。
- 打包 v1.10.0 **全屏剪辑工作台 E2E**（临时 userData：2 段 4s/3s 真实资产）：
  - 布局：监视器 934×582、时间线 934×288、媒体池 2 项；初始为旧版 2 段位置映射；
  - 真实播放：点击播放 1.2s 后 `aria-pressed=true`、时码 `00:00:01:04`、活动视频 currentTime≈1.15s、readyState 4；暂停后停止；
  - 拖拽修剪：首段 4.0s → 3.5s（落库 `trimEnd: 3.505`、`sourceIndex: 0`）；总时长 7.0→6.5s；
  - 标尺定位 1.998s → 分割：2→3 段（1.998s / 1.507s / 3.0s），前后段共用 `sourceIndex: 0`，新 ID；选中后半段；
  - 复制 3→4、删除回 3、撤销回 4；把片段 B 从第 4 位拖到第 2 位；2× 变速使 B 3.0→1.5s；媒体池添加 B 4→5、撤销回 4；全程自动保存到显式 `clips`；
  - 转场改为淡入淡出 0.4s：时间线总长 6.5s → 预计成片 5.3s（序列/导出页一致显示）；
  - 键盘：空格播放/暂停、→ 逐帧、Delete 删片段、Ctrl+Z 恢复均通过；
  - 完成返回 `/studio/[id]?node=edit-main`，节点保持选中、检查器打开，fit 视图正常。
- 打包 v1.10.0 **Worker 集成（真实 ffmpeg + ffprobe）**：
  - 显式分段无转场：4 段（同源拆 2 段 + 重复 1 次 + 另一源）`audioMode=none` 输出 6.000s；0.4s 淡入淡出输出 4.792s（24fps 115 帧）；
  - 转场 + 原声（打包工作台最终状态：4 段、`audioMode=concat`、淡入淡出 0.4s、2× 片段）：修复前音轨 6.600s 把容器拉长（视频 5.333984s）；修复后视频 5.333984s（128 帧）、音频 5.312s、容器 **5.334s**，与工作台预计 5.3s 一致，ffprobe 流起始时间均为 0。
  - `audioMode=mix` 与 `audioMode=first` 在同一时间线均输出 **5.334s**；`first` 首次复测报 ffmpeg 未连接输出错误，改为仅生成实际消费的音频链后通过。
- 打包 v1.10.0 **性能基准**（144 节点/102 连接，`scripts/studio-perf-bench.mjs packaged`，两次）：
  - 初始渲染 **348 / 355 ms**（v1.9.0：549ms）；2s 空闲 TaskDuration **80 / 78 ms**、long tasks 0；提示词 40 字符平均 **16.6 / 17.0 ms**、p95 **19.1 / 21.6 ms**、>50ms 0；堆内存 **44 / 47 MB**；
  - 平移/缩放 TaskDuration **524 / 566 ms**（v1.9.0：183ms），平均帧间隔 11.12 / 11.26ms、p95 8.40 / 8.50ms、2 个 long task（~153/101、164/99ms）。原因：v1.9 的初始 fitView 因节点提前上报尺寸而未生效（从 scale=1 起缩放，40 次滚轮很快达到 maxZoom，多数事件无实际重绘）；v1.10 修复后从约 0.19 的完整入镜比例起缩放，40 次滚轮都触发真实重绘。尚未对低缩放起点的重绘做额外优化，记录为已知性能回退点；其余指标均优于或持平 v1.9。
- Docker：默认 `novaflow` 栈重新构建并重建为 **1.10.0**（web/worker 镜像内 `package.json` 均为 1.10.0），`db`/`web`/`worker` 健康，`/api/health` 200；Web `/api/mcp`、`/api/desktop/mcp` 仍 404。
- 临时测试数据：开发阶段使用的真实桌面资料中临时测试工作流与 2 个临时资产已删除，演示工作流 `edit-final` 的片段/位置恢复原值；打包验收使用 `%TEMP%\novaflow-v110-pack` 独立 `--user-data-dir`（不污染日常资料）。
- 文档：`docs/video-workbench.md`（工作台/数据结构/边界/验证）、`docs/editor-ux.md`（检查器/拖拽/相机/批量节点/验证）、`docs/release-notes-v1.10.0.md`、本文件 §17。

## 18. v1.11.0 分镜表、人物定义、白模设计与 AI 分镜成片发布记录（2026-12-19）

### 18.1 代码与发布信息

- 功能提交：`a0de7167390f6bcce4d0de215ec66ac9fc17704b` `feat: add storyboards, character blocking and AI storyboard workflow`（47 files，+8182/-78）。
- Tag：`v1.11.0` → `a0de7167390f6bcce4d0de215ec66ac9fc17704b`。
- Release ID：`489213138`，[NovaFlow Studio v1.11.0](https://github.com/jxy162/novaflow-studio/releases/tag/v1.11.0)，最新正式版本（非 draft、非 prerelease、`make_latest`），共 **5 个资产**（Windows 3 + macOS 2，无 `latest-mac.yml`）。
- CI run：[50506510497](https://github.com/jxy162/novaflow-studio/actions/runs/50506510497)（head `a0de716`）：`verify`、`docker` 成功。
- macOS Workflow run：[50506659868](https://github.com/jxy162/novaflow-studio/actions/runs/50506659868)（head `a0de716`，dispatch `release_tag=v1.11.0`）：`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功；x64/arm64 均通过 runtime Mach-O 验签/架构、Bundle 元数据、runtime smoke、上传前后 Windows 资产校验。
- Windows 打包：`pnpm desktop:prepare`（Next build + tsup + desktop runtime + MCP bridge）→ `pnpm exec electron-builder --win nsis --config.electronDist=node_modules/electron/dist`；`scripts/smoke-desktop-runtime.mjs desktop/runtime` 通过（含 0006 迁移、Web health、Worker 启动）。
- 文档：新增 `docs/preproduction.md`、`docs/release-notes-v1.11.0.md`、`docs/storyboard-editor.png`、`docs/white-model-designer.png`、`docs/ai-storyboard-mode.png`、`docs/character-definitions.png`；更新 `docs/agent.md`、`README.md` 能力条目（README 仅提交本项目 hunk，用户原有未提交的 marketing 链接/截图与 `marketing/` 未纳入）。

### 18.2 本次主要内容

- **分镜表**（`/storyboards`、`/storyboards/[id]`）：Markdown 表格/标题字段块/编号回退自动识别；识别预览、导入/导出 Markdown 与携带人物/白模快照的 JSON 分镜包；逐镜编辑、自动保存、乐观锁冲突提示、新增/复制/删除/排序、自动补全提示词和实际注入预览。
- **人物定义**（`/characters`）：外貌/服装/性格/身份/提示词、从素材库引用 8 张参考图（主参考图）、人物关系；删除时清理关系、白模站位与分镜引用。
- **白模设计**（`/white-models`）：俯视舞台拖拽人物/相机、朝向、姿态、景深、机位/FOV、素材库参考图；自动推导画面左右、前景/中景/后景、相对位置与距离。
- **视频生成注入**：`video.config` 新增 `characterIds`、`whiteModelId`、`referenceSource`；Worker 追加人物设定、人物关系、白模机位/站位/相对位置，按 `auto/connected/whiteModel/character/none` 选择唯一参考图；旧节点保持空上下文。
- **AI 助手**：普通方案模式可读取人物/白模目录并在节点中引用；新增 AI 独有的「分镜成片」模式（`POST /api/workflows/[id]/agent/storyboard` + AI 面板/分镜编辑器入口），解析分镜、AI 补全提示词（无模型/失败回退本地模板）、生成逐镜视频 → 显式 `sourceIndex` 剪辑 → 输出，并在应用方案时由服务端同步创建/更新分镜表。
- 新迁移 `db/0006_storyboards_characters.sql`：`storyboards`、`characters`、`white_models` 及 `agent_solutions.storyboard*`；已应用到本地 Docker 数据库（`[migrate] applied 0006_storyboards_characters.sql`）。未改旧迁移文件。

### 18.3 验证与运行数据

- `pnpm typecheck`、`pnpm test`：**28 个测试文件 / 315 个测试**全部通过；新增 `tests/storyboard-markdown.test.ts` 12、`tests/storyboard-workflow.test.ts` 7，既有 27 个文件测试未修改且全部通过。
- 开发环境真实 Postgres API E2E：
  - 3 张素材 → 2 人物（关系 1）→ 1 白模（2 站位）→ Markdown 3 镜解析/导入 → MD/JSON 导出 → JSON 再导入（匹配同名人物/白模，无重复创建）→ 关联工作流 → AI 分镜成片（本地回退）→ 应用：工作流 v3→v4（5 节点/4 边），分镜 v11→v12、`source_format=ai`、prompt/videoNodeId 回填；同轮多方案不重复建表，重复应用幂等。
  - 本地 OpenAI 兼容 mock LLM：3/3 镜头返回 `AI-ENHANCED` 提示词，`enhancedShots=3`，模型信息与 usage 入库，无回退 warning；应用后分镜 v12→v13、prompt 全部增强。
  - 本地 mock 视频 provider + 新源码 Worker：单镜头视频运行成功；请求 prompt 实际包含「人物设定」「人物关系」「白模站位与空间关系」、中景/平视/FOV、画面左侧/右侧与相对位置；`image_url` 为白模主参考图 `data:image/png;base64,...`（30282 字符），确认 `referenceSource=auto` 在无连线图时选择白模参考图。
  - 删除级联：删除周屿 → 林夏关系 1→0、白模站位 2→1、分镜人物引用 2/2/1→1/1/1；删除白模 → 分镜 `whiteModelId` 全清空。
- 开发环境 Edge headless UI E2E：分镜导入预览/创建；编辑器改描述自动保存、添加/删除镜头、人物开关、自动补全提示词；白模拖动人物 (25,70)→(16.3,63.5) 落库；人物编辑性格保存；从分镜编辑器进入 AI 助手分镜成片、提案、应用、打开分镜表；视频节点 400×720 检查器人物/白模多选与开关落库。
- 打包 v1.11.0（`release/win-unpacked/NovaFlow Studio.exe`，独立 `--user-data-dir=%TEMP%\novaflow-v111-pack`，不污染日常资料）：
  - 干净演示数据：2 人物（林夏/周屿，1 条关系）、1 白模（天台对峙，2 站位）、3 镜分镜表；从分镜编辑器进入 AI 助手「分镜成片」→ 应用后工作流 v1→v2（5 节点/4 边）、分镜 v2→v3、`sourceFormat=ai`，3 镜 prompt 与 `videoNodeId` 回填；
  - 分镜编辑器自动保存 v3→v4；视频节点检查器 400×720，显示 2 人物选中且白模 `天台对峙` 选中并落库；
  - `desktop/runtime/dist/worker/index.js` 含 `loadCharacterGenerationContext` 与 `referenceSource` 注入代码；内嵌 Worker 启动/健康正常。桌面版默认 `ALLOW_PRIVATE_EGRESS=false`，所以打包环境无法直连本地 mock 视频 provider 做真实请求；真实 Worker 注入+参考图端到端由同源码 dev Worker 验证，打包版由 bundle 检查与启动 smoke 覆盖。
  - 打包版文档截图：`storyboard-editor.png`（1900×1050，宽屏详情并排）、`white-model-designer.png`、`ai-storyboard-mode.png`、`character-definitions.png`（1500×950）。
- Docker：`docker compose up -d --build` 重建默认 `novaflow` 栈为 **1.11.0**（web/worker 内 `package.json` 均 1.11.0）；`db`/`web`/`worker` healthy，`/api/health` 200；通过 Docker Web 验证 `/api/storyboards`、`/api/characters`、`/api/white-models` 为空（清理后）且 `/api/storyboards/parse` 能解析 Markdown。`.dockerignore` 增加 `.tmp-*`、`marketing`，避免临时 profile 与宣传素材进入 Docker 构建上下文。
- 清理：真实 Docker DB 中本轮全部 `[E2E 1.11]` 分镜表/人物/白模/工作流/Provider/LLM profile、`E2E-1.11-*` 素材与运行记录已删除并逐项断言为 0；临时 dev 数据目录、`%TEMP%\novaflow-v111-pack`、本地 mock 服务、dev server、worker、DB proxy 均已停止/删除。

### 18.4 v1.11.0 Release 最终资产

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-Setup-1.11.0.exe` | 204576606 | `82afa49d7c4355e9306c8a0a1cf08fad987a1290cc417a278af69745e7e32ba9` |
| `NovaFlow-Studio-Setup-1.11.0.exe.blockmap` | 213515 | `de8cbb44c9d263a8edb8bfd2dd17de92ab1e8ef90c16eab543ef474799400e0f` |
| `latest.yml` | 362 | `92d5c0cb82af8d3512a865d2a5c55c51aa081ab49a2544f364536a2c20570273` |
| `NovaFlow-Studio-1.11.0-x64.dmg` | 318291211 | `74626abf5791ed5fc8981cc3163ae8f824d96935d4c0a7b4252e2f6d8f0d28a3` |
| `NovaFlow-Studio-1.11.0-arm64.dmg` | 287098641 | `a5085408839e8ba835abe79b359e5ac60455ee596e57afb6edfac577450dbab2` |

### 18.5 已知边界与说明

- 分镜表/人物/白模库以创建者为所有者；`.novaflow.json` 分享仍为 v1，不内嵌这些定义；分镜 JSON 包携带快照，可跨实例迁移人物/白模（素材文件需另行携带）。团队协作者运行共享工作流时，解析不到他人私有引用则按空上下文降级。
- 白模设计为俯视摆位/机位设计与自然语言空间推导，不是 3D 渲染器；不自动生成白模参考图。生成节点仍只支持一张参考图，`imageGen` 未接入人物/白模选择；预览不模拟参考图注入/转场/混音/编码。
- 分镜成片在无 LLM 或 AI 调用失败时使用本地提示词模板回退（回复/ warning 明确说明）；普通工作流方案仍要求配置 AI 模型。不自动执行工作流。
- 本版未重跑 v1.10 的 144 节点 Studio 性能基准；已验证新旧功能界面、检查器 400×720、自动保存和 Worker 注入无交互/功能回退。v1.10 的平移/缩放性能回退点（修复 fitView 后基准约 524–566ms）仍记录在 §17.4。
- macOS 产物继续使用 ad-hoc 签名、未公证；首次打开需按既有说明在「隐私与安全性」中放行。发布与运行期间发生过一次 DSH 崩溃及 Docker Desktop 重启；所有验证均在恢复后重新执行，数据未受影响。
