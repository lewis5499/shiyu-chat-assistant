# 拾语 ShiYu 1.1.0

拾语是一款整理微信、QQ 等聊天导出记录的桌面应用。它支持本地搜索、逐会话记忆、周期报告、原文引用、工作待办和归档。用户可按需连接 DeepSeek 兼容服务或 Ollama。

**首次使用和升级前请先看 [使用与升级说明](SHIYU-1.1.md)。** 本版从用户明确选择的聊天导出文件读取数据，不再连接微信进程。旧工作区的自动同步授权不会沿用。

## 快速开始

1. Windows x64 用户可运行 `ShiYu-Setup-1.1.0.exe` 安装，或直接运行 `ShiYu-Portable-1.1.0.exe`。目录版请完整解压后运行 `ShiYu.exe`。本地构建未签名。
2. 首页用「批量导入」选择会话和日期，用「选择文件」可以回读拾语 ZIP。核对发言人、时间和数据合并方式后再导入。先体验可在空工作区导入虚构示例。
3. 按 **Ctrl+K** 搜索消息，点击结果定位到原文。用「＋ 待办」记录行动项，在「待办」中筛选、编辑或完成。
4. 在「总结」选择周期及会话。在「提问」指定日期和聊天对象，可切换为仅本机检索。
5. 工作区 JSON 用于恢复结构化数据，不含媒体原件。全量 ZIP 包含可用媒体，范围 ZIP 不包含全局报告和台账。请妥善保管聊天文件及备份。

## 开发与校验

本次构建环境使用 Node.js 24、npm 11 和 Electron 44。以下命令在项目根目录运行。

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd start
```

`npm.cmd run dist` 生成 Windows x64 安装包、便携版、目录版 ZIP 和校验值，不发布到远程服务。已有本机 Electron 二进制时也可在完成 build 后执行以下命令。

```powershell
.\node_modules\.bin\electron-builder.cmd --win nsis portable --publish never --config.electronDist=node_modules/electron/dist
npm.cmd run qa:package
node scripts/package-assets.mjs
```

`qa:package` 检查目录版内实际打包的资源、主进程、预加载桥接、导入线程和工作区持久化。它用模拟的 Electron 原生接口运行。`npm.cmd run qa:release` 则启动 Windows 窗口进行交互验证。两者均在 `.test-data` 下生成独立的测试数据。macOS 构建入口保留在 `npm run dist:mac`，须在对应平台单独验证。

主要模块位于 `src/main`、`src/renderer` 和 `src/shared`。运行时打包范围由 `electron-builder.yml` 指定。开发目录中的旧版独立工具不进入本版构建和测试。

## 清空数据的范围

「清空拾语数据」会清空工作区、自动备份及拾语复制的附件，同时停止本次文件跟踪。微信或 QQ 的原始数据、另存到工作区外的导出文件和模型设置不受影响。先备份再操作。

## 作者与许可

作者 lewis5499，个人独立开发。版权 © 2026 lewis5499。许可见 [LICENSE](../LICENSE)。依赖与第三方格式遵循各自的许可。感谢 ChatLab 和 QQ Chat Exporter 等项目的格式参考。

请只处理本人或已获授权的聊天记录。模型输出可能出错，请核对原文。
