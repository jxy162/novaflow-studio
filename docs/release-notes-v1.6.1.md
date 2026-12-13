# NovaFlow Studio v1.6.1

## 修复

- 修复 Windows 安装版 Worker 无法加载 `sharp` 的问题。
- 安装包运行时现在包含完整的 libvips DLL：
  - `libvips-42.dll`
  - `libvips-cpp-8.17.3.dll`
  - `sharp-win32-x64.node`
- 修复 Next.js standalone 追踪丢失 sharp 平台依赖的问题。
- Worker 启动恢复正常，图片生成、缩略图、图片导入和媒体处理重新可用。

## 验证

- 全新安装后启动测试
- Worker 启动与 `sharp` 加载测试
- 本地视频剪辑输出视频 + 音频测试
- Windows 安装包与 `latest.yml` 校验