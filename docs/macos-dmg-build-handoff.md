# NovaFlow Studio 1.6.6 macOS DMG 构建交接文档

> 交接日期：2026-12-15  
> 仓库：`jxy162/novaflow-studio`  
> 版本：`1.6.6`  
> 分支：`main`  
> 基线提交：`ee43cc32ef426305ce945329445e70e5e6e585aa`  
> 当前状态：工作区有未提交的跨平台改动；**尚未创建 macOS 工作流，尚未执行 macOS 构建、签名验证、上传或推送。**
>
> **接手后更新（2026-12-17）**：以下 §0–§9 保留交接时的原始记录；接手后的提交、真实 macOS CI 验证、Release 资产与 Windows 资产核对结果见 §10。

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

### 10.1 提交与工作流

- `e25508c` `ci: add macOS DMG build workflow`：新增 `.github/workflows/build-macos.yml`，配置 `mac.timestamp: "none"`，补齐 `docs/desktop.md` 末尾换行。
- `48fbd22` `ci: harden macOS release verification`：修正 macOS 源 trace 符号链接误报，增加 main 分支限制、runtime 内 Mach-O 逐个验签与架构检查、Windows 资产基线及全量非 DMG 资产不变校验。
- `7bb0bbe` `fix: canonicalize runtime path in desktop smoke test`：修复 macOS `mktemp` 的 `/var` 与 Node `require.resolve` 的 `/private/var` 前缀不一致导致的 smoke 误报。
- `f54a676` `feat: overhaul studio node editing experience`：新增可配置输入/输出端口、平滑曲线连线、剪辑时间轴、节点旁浮窗编辑器、聚焦编辑视图、拟物 3D 内嵌运镜和轨迹回放。
- `6669932` `fix: align timeline clips with multi-video outputs`：修正多视频输出来源的时间轴 1:N 片段映射；额外输入仅开放节点实际支持的数据类型，并增加连接数据类型及单连接输入校验。
- 以上提交均已推送到 `origin/main`；最新 macOS 产物由 `main@6669932d921f3f898c99573f7bc08fdf1eaeb331` 构建。
- 初轮构建与 UX 升级后重建期间，GitHub 托管 arm64 runner 均遇到容量限制且未分配 runner；两次均对同一 run 的失败 job 执行 `gh run rerun --job` 后成功，并复用已成功的 x64 结果。

### 10.2 真实 macOS CI 结果

- 初轮 Workflow run：[49851070738](https://github.com/jxy162/novaflow-studio/actions/runs/49851070738)（attempt 2），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- UX 升级后 Workflow run：[49871436664](https://github.com/jxy162/novaflow-studio/actions/runs/49871436664)（attempt 3，head `6669932`），`Build x64`、`Build arm64`、`Upload DMGs to release` 全部成功。
- 两个架构均在真实 macOS runner 上完成：`pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm desktop:prepare`、DMG 构建、DMG 挂载/复制、Bundle 元数据校验、签名校验、Mach-O 架构校验、runtime smoke 测试。
- 签名：`identityName=-`、`identityHash=none`；应用 `Signature=adhoc`、`TeamIdentifier=not set`；x64 与 arm64 各校验了 133 个 runtime Mach-O 的 ad-hoc 签名与目标架构。
- 运行时：`ffmpeg`/`ffprobe`、嵌入式 PostgreSQL、迁移、sharp/libvips、Next.js `/api/health`、Worker 启动均通过 smoke 测试；`/api/health` 返回 `{"status":"ok"}`。
- Release 中没有 `latest-mac.yml`；构建、下载和上传后均有断言。

### 10.3 最终 Release 资产（v1.6.6，2026-12-17 UX 升级重建）

| 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `NovaFlow-Studio-1.6.6-x64.dmg` | 316201190 | `b870d54a5ecb851716fe6b5dc31c7e3aabf68d9fde7a6e2a78f28060ae004e14` |
| `NovaFlow-Studio-1.6.6-arm64.dmg` | 285024857 | `ac8687e10691c7208395908c266883954c73c49b766ad0797a72ad69f80c3396` |

原 Windows 资产在上传前后的 `id`、`name`、`size`、`digest`、`updated_at` 全部一致，未被删除或替换：

| Windows 资产 | 大小（bytes） | SHA256 |
| --- | ---: | --- |
| `latest.yml` | 359 | `40f2095679177acc99925b60c4c4778811c3fc9e40b1a591b12bff320f2d881b` |
| `NovaFlow-Studio-Setup-1.6.6.exe` | 208841050 | `4a04b0104281852294aaf33b5484951befb4b54f02490435695a40e14300816b` |
| `NovaFlow-Studio-Setup-1.6.6.exe.blockmap` | 215495 | `1bb545c8abcdcdc9499c371c4221741287fb3e8941f1792e2892843911b67356` |

说明：`v1.6.6` tag 仍指向 `57a6e38650643399a2c8780020d69c5660db9d09`；本次按交接要求向既有 v1.6.6 Release 增补并重建 DMG，未移动 tag，也未改动 Windows 资产。Windows 资产来自原 tag 构建；最终 DMG 来自包含 macOS 跨平台改动与 UX 升级的 `main@6669932`。

### 10.4 本地回归

- UX 升级后：`pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`（11 个测试文件、73 个测试）、`pnpm build` 通过。
- Windows 版本：`pnpm desktop:dist` 成功生成 `NovaFlow-Studio-Setup-1.6.6.exe`（202648998 bytes，SHA256 `3d7967165cb81e5aa3f2515d04a76452dbaede917d87e71247890c8f66227035`）、blockmap 与 `latest.yml`；`release/win-unpacked` 的 runtime smoke、打包应用实际启动（窗口“概览 · NovaFlow Studio”、`/api/health` ok、`/login` HTTP 200、关闭后服务停止）均通过。此 Windows 构建为本地产物，未上传替换 Release 既有资产。
- Docker：使用默认项目 `novaflow` 执行 `docker compose up -d --build`，`db`/`web`/`worker` 均为 healthy，迁移成功，`/api/health` 返回 `status=ok`，`/login` 返回 HTTP 200；未保留额外测试栈或测试数据卷。
- 无头 Edge 验证：Bezier 连线、端口增减与刷新持久化、节点旁 18px 间距浮窗、聚焦放大居中及背景变暗、时间轴修剪/变速/静音/重排/刷新持久化、多视频输出的 3 段时间轴展开、节点内嵌 3D 与轨迹播放均通过，页面无运行时错误。

### 10.5 验收声明与未验证项

- **当前仅为 ad-hoc 签名，未使用 Apple Developer ID 证书，未通过 Apple 公证。** 首次打开可能触发 Gatekeeper，需要在“应用程序”中右键应用 → 打开，或在“系统设置 → 隐私与安全性”中允许。
- CI 已在真实 macOS runner 上验证签名、架构、Bundle 元数据与 runtime smoke；但 CI 不能替代真机 Gatekeeper 图形界面和完整 Electron 应用窗口的人工首次打开验证，该项仍需在真实 Mac 上执行。
