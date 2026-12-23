# 拾语 macOS 版构建与安装说明

## 先说结论

当前工程是在 **Windows** 上开发和打包的。Windows 上可以构建 Windows 的 NSIS 安装包，但**不能在 Windows 上生成、签名或验证 macOS 的 `.dmg`**：DMG 制作需要 macOS 自带的 `hdiutil`、`codesign` 和 `notarytool`，electron-builder 也直接拒绝在 Windows 上构建 macOS（本机实测报 `Build for macOS is supported only on macOS`）。

所以仓库里**没有**一个假装可用的 Mac 安装包。Mac 版已经做了代码适配与构建配置；需要在一台 Mac 上执行下面的脚本，才会得到 `release/ShiYu-1.0.0-universal.dmg`。

## 需要什么

- macOS 12 或更新版本（Intel 或 Apple Silicon 均可）
- Node.js 22 或更高（推荐 24）与 npm
- 可选的 Apple Developer 账号：
  - **没有它也能构建 DMG**，但 App 没有签名/公证，第一次打开需要右键 App → 打开；
  - 要做成“双击 DMG、拖进 Applications、双击就能打开”的分发安装包，必须有 Apple Developer ID Application 证书并完成 notarization。

## 在 Mac 上一键构建

1. 把本项目 Git 仓库拷到 Mac 上（或 `git clone`）。
2. 双击 `scripts/build-macos.command`，或在终端执行：

   ```bash
   bash scripts/build-macos.command
   ```

   脚本会检查系统和 Node，执行 `npm ci`、`npm test`、`npm run build`、`npm run dist:mac`，然后打开 `release/`。

3. 产物在 `release/`：

   - `ShiYu-1.0.0-universal.dmg`（Intel + Apple Silicon 通用安装镜像）
   - `ShiYu-1.0.0-universal.zip`
   - `RELEASE_CHECKSUMS-mac.txt`

也可以手动执行：

```bash
npm ci
npm test
npm run dist:mac
```

## 构建通用 DMG 的配置

`electron-builder.yml` 的 macOS 配置：

- `mac.target: dmg + zip`，`arch: universal`（相同安装包同时支持 Intel 和 Apple Silicon）
- `build/icon.icns`、`build/entitlements.mac.plist` 已加入仓库
- `hardenedRuntime: true`，并准备了 JIT/库验证等 Electron 需要的 entitlements
- `appId: com.shiyu.chatassistant`

## 签名与公证（可选，但推荐正式分发时使用）

在 Mac 上准备 Apple Developer ID Application 证书（`.p12`）。electron-builder 自动识别以下环境变量：

```bash
export CSC_LINK="/absolute/path/to/DeveloperIDApplication.p12"
export CSC_KEY_PASSWORD="p12-password"
export APPLE_ID="your-apple-id@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="app-specific-password"
export APPLE_TEAM_ID="YOURTEAMID"
bash scripts/build-macos.command
```

设置这些变量后，electron-builder 会签名并自动提交 Apple notarization。没有这些变量时仍可构建，但属于未签名包。

未签名包的首次打开步骤（只在本人可控的测试机器上使用）：

1. 打开 DMG，把「拾语」拖到「应用程序」。
2. 在「应用程序」里右键「拾语」→「打开」，或到「系统设置 → 隐私与安全性」点击“仍要打开”。
3. 不要在不明来源的安装包上关闭整个 Gatekeeper。

## GitHub Actions 构建

仓库包含 [`.github/workflows/build-macos.yml`](../.github/workflows/build-macos.yml)：

- 把仓库推到 GitHub 后，在 Actions 里运行 **Build macOS DMG**（或推送 `v*` tag）。
- 工作流使用 `macos-latest` 与 Node 24，执行测试、universal 构建，并上传 DMG/ZIP 与校验值。
- 如需签名和公证，在仓库 Secrets 配置 `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`；不配置时生成未签名包。

## 已完成哪些 macOS 适配

- 窗口：macOS 使用 `hiddenInset` 标题栏和原生红绿灯按钮；标题栏内容为红绿灯留出左侧空间；Windows 保留原来的 `titleBarOverlay` 深色标题栏适配。
- 菜单：macOS 提供标准应用菜单（关于、隐藏、退出）和编辑菜单（撤销、复制、粘贴、全选），保证 Cmd+C/V 正常工作。
- 字体：加入 `-apple-system`、`SF Pro`、`PingFang SC` 等系统字体回退；数字字体也带 macOS 回退。
- 托盘：最小化时 Windows 隐藏任务栏按钮、macOS 隐藏 Dock 图标；托盘菜单和再次启动拾语恢复窗口的逻辑跨平台。
- 数据：数据路径使用 Electron 的 `app.getPath('userData')`；文件导入、归档、报告、问答、导出、空工作区、自动备份等纯 Node 逻辑不依赖 Windows。
- 打包：已配置 `.icns`、entitlements、universal 构建、DMG 校验值脚本。

## macOS 上当前的功能边界

- **“从本机微信读取”和微信新消息自动同步仍只支持 Windows 微信 4.x**（依赖 Windows 的 WCDB 密钥提取与 `xwechat_files` 数据库布局）。Mac 版导入请使用「选择文件」，导入已导出的聊天记录/拾语归档。
- 因而设置页不会出现「微信新消息自动同步」卡片；其它页面、总结、提问、待办、导出、备份、托盘均可使用。
- 本机没有 Mac，因此上述 macOS 窗口/托盘/签名/公证流程**还没有在真实 macOS 上验收**。请在 Mac 上先运行 `npm test`，再手动检查：首次启动空工作区、导入文件、生成总结、导出、深色模式、最小化到托盘、从托盘恢复、退出。
- 如果 macOS 上出现界面或签名问题，请把 Mac 型号、macOS 版本、Node 版本和终端中的构建日志发回来；这些只能在 macOS 上复现和修正。

## 为什么不做“Windows 上硬造 DMG”

用第三方工具拼一个未签名/未验证的磁盘镜像文件，不能保证挂载、拖拽、Gatekeeper、Apple Silicon 运行或后续升级正常；把它称为“可用的一键安装包”是不负责任的。正确做法是在 macOS 上用 Apple 的官方工具构建并验证；本仓库已经把这套流程配置好。
