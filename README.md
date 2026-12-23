# 拾语 ShiYu · QQ / 微信聊天总结与工作进展助手

> 用来整理本机微信或 QQ 的聊天记录，生成一段时间内的总结，也可以把聊天里答应的事情整理成待办。

拾语是一个 **Windows 桌面应用（Electron）**。它可以直接读取这台电脑上已登录的微信 4.x 本机数据库，也可以导入 QQ、微信等工具导出的文件；所有记录都在本机分类归档，为每个聊天对象单独保存上下文，并生成一段时间内的总结、工作待办、趋势和情绪分析。配置 DeepSeek API 后，还可以用 AI 生成总结、回答问题、写回复草稿。

![拾语首页](docs/screenshots/01-dashboard.png)

## 直接使用

构建产物在 `release/`：

- **安装版**：`ShiYu-Setup-1.0.0.exe`（推荐；可为当前用户安装，带开始菜单与桌面快捷方式）
- **便携版**：`ShiYu-Portable-1.0.0.exe`（单文件自解压运行）
- **免安装目录版**：`ShiYu-win-unpacked-v1.0.0.zip`（解压后运行 `ShiYu.exe`）
- **macOS（测试包）**：`release/ShiYu-1.0.0-universal.dmg`（Intel + Apple Silicon 通用，223 MB）及 `ShiYu-1.0.0-universal.zip`，已由 GitHub Actions 的 macOS runner 构建并发布在 [macOS 测试版 Release](https://github.com/lewis5499/shiyu-chat-assistant/releases/tag/v1.0.0-mac-unsigned)。**当前未签名、未公证**，首次打开要右键 App →「打开」；尚未在真实 Mac 上人工操作验收。之后可在 Mac 上运行 `bash scripts/build-macos.command` 或使用 GitHub Actions 重建，详见 [docs/MACOS_BUILD.md](docs/MACOS_BUILD.md)。

Git 仓库只保存源码、测试、文档和资源；`node_modules/`、`release/` 等构建产物已在 `.gitignore` 中忽略。克隆后执行 `npm ci` 和 `npm run dist` 会依次构建安装版、便携版、解压版 ZIP，并把最新文档与校验值放进 `release/`。安装包的 SHA-256 见 [docs/RELEASE_CHECKSUMS.txt](docs/RELEASE_CHECKSUMS.txt)。

> 如果在本机受限的自动化/沙箱环境中，`ShiYu.exe` 直接启动没有窗口，请双击随包提供的 **`启动拾语-兼容模式.cmd`**。它以 `--no-sandbox` 和项目内的独立数据/配置目录启动，不影响普通用户使用安装版。详见 [TEST_REPORT.md](docs/TEST_REPORT.md)。

第一次打开时是**空工作区**，不会自动生成示例数据。在首页点「从本机微信读取」或「选择文件」开始导入；导入前会显示发送者、消息数和消息样例，并请你确认哪一位是你。想先看看界面，可以点「导入示例数据」载入虚构的「星云 2.0」示例工作区，页面会显示「示例」标记；之后可以随时清空或替换成自己的记录。

## 主要功能

### 导出和导入

- 在「导出与导入」页可以导出完整 ZIP；右上方也能直接导出所有聊天记录。
- 自动分为 `01_文字记录`、`02_图片`、`03_语音`、`04_视频`、`05_文件`、`06_表情`、`07_链接`、`08_位置`、`09_系统消息`、`10_其他` 等目录；媒体保留原始文件名与原件。
- 附带 `00_归档总览.md`、`索引/消息明细.csv`、`索引/媒体附件.csv`、`索引/会话列表.csv`、`索引/分类统计.json` 与 `11_AI总结/`（全部周期报告 + 工作台账 CSV）。
- 支持按聊天对象、项目分类、最近 30 天或自定义时间段导出；缺失的附件会单独列出。
- 导出的 ZIP 可以再次导入拾语（图片、语音、视频和文件会一并还原）。

### 每个聊天对象都有单独的上下文

- 每个聊天都有单独的摘要、长期记忆、常聊的话题，以及已经总结到哪里、当前是第几版这些信息。
- 第一次点击「总结全部历史消息」时，会从头看完这个聊天的所有记录；之后再点「总结新消息」，只处理上次总结之后的内容，之前的摘要和长期记忆会保留下来。
- 周期总结也会保留上一版的内容，再加入新消息，报告中会写明版本和原始消息来源。
- DeepSeek 叙事 + 本地计算：AI 负责归纳、解释与预测；消息量、话题占比、情绪温度、趋势估算由本机计算，数字不交给模型改写。
- 没有 API Key 也可使用：内置确定性的本地分析引擎，覆盖总结、检索问答与回复草稿。

### 按天、周、月、年或自选时间段生成总结

- 支持日报、周报、月报、年报和自定义日期范围；可以统计所有聊天、工作聊天、私人聊天，或者只选一个聊天。
- 每份报告包括：
  - 概览和建议
  - 工作进展（已完成、进行中、遇到阻碍、待处理，以及负责人和截止时间）
  - 要点
  - 与上期相比的新变化
  - 需要留意的问题
  - 趋势预测（预计消息量、方向、依据和风险等级）
  - 话题与关键词
  - 情绪与沟通（情绪温度、积极/中性/消极占比、友善程度、压力程度）
  - 原话摘录
- 每个要点/进展/原话都能点回**原始消息**，并查看前后文。
- 首次总结覆盖整段历史；后续对同一周期再次生成会合并新增消息并升级版本。
- 在「工作进展」页面可以直接调整待办状态，页面会汇总完成率、遇到阻碍和今天到期的事项。

### 向聊天提问与回复辅助

- 在你选择的时间和聊天中查找。没有配置 DeepSeek 时，会列出相关的原话并标明出处；配置后，DeepSeek 可以根据这些内容回答，并保留引用来源。
- 可继续追问，提问历史保存在本机。
- 可以选择要回复的聊天、语气（简洁 / 温和 / 直接 / 幽默）和你想要表达的意思，生成 3 条回复草稿。需要你自己复制并发送，拾语不会自动发消息。
- 发送到 DeepSeek 前自动脱敏手机号、邮箱、身份证号和银行卡号（可关闭），API Key 使用 Windows 安全存储加密。

## 界面设计原则（参考本机 Electron 工具）

> 依据用户指定，参考 E 盘 **管线仪** 与 **测斜仪** 的 Electron 版 UI：`GeoPig+（GeoPig_cpp_gui）`、`inclinometerAnalysis-WebUI` 与 `inclinometer-WebUI`。

最终界面继承的核心原则：

- 冷蓝灰中性色 + 单一主蓝 `#3678ee`；深色模式使用深海军蓝与更亮的功能蓝。
- 46px 桌面标题栏、74px 图标导航栏、聊天侧栏、主工作区、右侧的聊天上下文或总结信息面板。
- 紧凑清晰的 14 / 13 / 12 字阶；Manrope 等宽数字；细线卡片 + 轻量玻璃与柔和阴影。
- 以数据工作台为中心：固定工具栏、状态色、可追溯证据、渐进披露。
- 按用户两轮反馈做了降噪：移除装饰性英文眉标、口号、重复说明与无用小字；次要信息收进折叠区、抽屉与原文弹窗。

完整分析见 [docs/RESEARCH_AND_UI.md](docs/RESEARCH_AND_UI.md)。

## 图片预览

| 周期总结 | 工作进展 |
| --- | --- |
| ![周期总结](docs/screenshots/03-reports.png) | ![工作进展](docs/screenshots/04-work.png) |
| **聊天记录与聊天上下文** | **向聊天提问** |
| ![聊天记录](docs/screenshots/05-chat.png) | ![向聊天提问](docs/screenshots/06-ask.png) |
| **导出与导入** | **设置** |
| ![导出与导入](docs/screenshots/07-archive.png) | ![设置](docs/screenshots/08-settings.png) |

> 顶部首页是首次打开的空工作区；下面的页面截图使用显式点击「导入示例数据」后的示例工作区。

## 导入真实的 QQ / 微信聊天记录

**直接读取本机微信（Windows，微信 4.x）**

1. 打开并登录电脑版微信，保持运行。
2. 本机已安装 Python 3.10 或更高版本（拾语用随项目附带的 [wcdb-key-tool](tools/wechat-local/README.md) 开源脚本，从运行中的微信进程读取数据库密钥；不修改微信程序，也不连接网络）。
3. 在「导出与导入」点「从本机微信读取」。拾语会自动找到当前账号的 `xwechat_files\<账号>\db_storage`，默认读取**最近 30 天**有记录的聊天。读取时只解密需要的消息、联系人和会话数据库到系统临时目录，解析完成后立即删除；密钥与临时明文不会写入项目、日志或导出包。
4. 在「从本机微信读取」弹窗里选择时间范围（最近 30 天 / 90 天 / 一年 / 全部历史 / 自定义日期），并勾选要导入的联系人或群。默认全选；可以搜索、清空、重新勾选。
5. 预览会列出聊天数量、消息数、时间范围与发送者，并自动预选「我」。确认后点「导入」「替换并导入」或「合并导入」。

> 图片、语音、视频、表情和文件目前只保留文字提示，不复制微信里的附件原件。选择「全部历史」时可能包含数万到几十万条消息，读取和保存会慢一些，建议先选需要的聊天，或分批导入。本机没有 Python 或微信未登录时，仍可用下面的文件方式导入。直接读取微信本机数据库和自动同步仅支持 Windows 微信 4.x；Mac 版使用下面的文件导入。

### 自动同步与自动备份

- 导入本机微信后，拾语会自动记录需要同步的聊天，并在后台**每 5 秒**检查这些聊天的本地数据库：**别人发来的消息和自己发出的消息**都会补进对应的聊天，其他未导入的聊天不会被加入。
- 新消息写入后会立刻自动保存 `workspace.json`，并同步刷新 `workspace.backup.json`，不需要手动点保存。
- 设置页的「微信新消息自动同步」卡片会显示同步状态、已导入聊天数量、上次新增时间和错误（如微信未登录）；可以随时暂停或重新开启自动同步。
- 自动同步只处理已导入的聊天；如果之后想增加聊天，重新点「从本机微信读取」并勾选即可。微信没有运行、Python 不可用或账号切换到其他微信账号时会保留当前数据并提示原因，恢复后继续重试。

### 最小化到托盘

- 点击窗口最小化按钮会隐藏到系统托盘（Windows 通知区域 / macOS 菜单栏图标），程序、自动同步和自动保存仍在后台运行。
- 点击托盘图标，或再次从桌面/开始菜单启动拾语，会恢复主窗口；托盘右键菜单提供「显示拾语」「隐藏到托盘」「退出拾语」。
- 关闭主窗口仍会正常退出程序；若想后台常驻，请使用最小化按钮。

**选择导出的文件**

在「导出与导入」里点「选择文件」，选择可信工具导出的记录；导入前会显示发送者、消息数和时间范围，由你确认本人身份。

| 来源 / 格式 | 支持情况 |
| --- | --- |
| 拾语归档 ZIP | 完整还原消息、聊天、本人标记与已导出的媒体 |
| ChatLab JSON / JSONL（v0.0.1 / v0.0.2） | 支持常见字段：meta、members、messages；媒体按占位记录 |
| QQ Chat Exporter JSON | 支持 QQChatExporter v6 的 `metadata + chatInfo + messages` 单文件；可还原 `localPath` 媒体；分块 JSON 暂不支持 |
| 微信 / QQ TXT | 识别 `YYYY-MM-DD HH:mm:ss 发送者：内容`、`发送者 日期时间`、多行正文、`[图片] / [语音] / [文件: xxx]` 等常用格式 |
| CSV | 需含时间、发送者、内容三列；支持中文或英文列名、类型、聊天、本人、附件名等字段 |
| HTML | 读取可见文本并按常用聊天文本格式解析（对只把消息放在复杂 DOM 属性里的导出模板可能不完整） |
| 通用 JSON | `messages: [{ sender, timestamp, text, type }]` |

文件格式的参考导出工具（不是拾语内置组件）：[QQ Chat Exporter](https://github.com/shuakami/qq-chat-exporter)、[WeChatMsg / 留痕](https://github.com/LC044/WeChatMsg)。ChatLab 标准见 [官方格式文档](https://docs.chatlab.fun/standard/chatlab-format)。本机微信读取的密钥提取脚本来自 [TANGandXUE/wcdb-key-tool](https://github.com/TANGandXUE/wcdb-key-tool)（MIT，源码与许可证保留在 `tools/wechat-local/`）。

更多格式细节、获取导出文件的方法与常见问题见 [docs/USER_GUIDE.md](docs/USER_GUIDE.md)。

## 接入 DeepSeek

1. 打开「设置 → DeepSeek 设置」。
2. 粘贴 API Key，Base URL 默认 `https://api.deepseek.com`，模型默认 `deepseek-flash`（快速整理）；需要深度分析时可在下拉里选 `deepseek-v4-pro`（会开启思考模式，速度更慢、费用更高）。
3. 点击「保存并测试连接」。
4. 回到「周期总结」「聊天」「向聊天提问」「回复建议」，按钮会自动切换到 DeepSeek 模式。

API Key 只在本机保存（优先使用 Electron `safeStorage` 的 Windows 加密存储），不会写入日志或导出包。使用 DeepSeek 时：

- 只有你主动生成总结、提问、更新聊天上下文或生成回复时才联网；
- 只发送选定范围的文本消息、问题/意图与已有上下文；
- 图片、音频、视频和文件原件不会上传；
- 请求失败不会覆盖已有报告或上下文，界面会显示具体错误原因。

> 2026-12 的 DeepSeek 官方文档只列出 `deepseek-flash` 与 `deepseek-v4-pro` 两个模型；旧的 `deepseek-chat` / `deepseek-reasoner` 已过时（官方旧名仍可能被临时路由到 Flash）。拾语会自动把已保存的旧模型名迁移为 `deepseek-flash` / `deepseek-v4-pro`，也可以手动填写兼容网关的模型名。

## 本机数据

- Windows 配置与数据目录：`%APPDATA%\ShiYu`（可通过 `SHIYU_USER_DATA_DIR` / `SHIYU_DATA_DIR` 覆盖，用于测试和兼容模式）；
- 聊天工作区：`%APPDATA%\ShiYu\workspace`；
- 媒体：`%APPDATA%\ShiYu\workspace\media`；
- 自动备份：每次保存时同步写入 `workspace.backup.json`；启动时若主文件损坏，会先用自动备份恢复。
- 手工备份：设置 → 本机数据 → 「备份聊天数据」或「从备份恢复」；备份文件是 JSON，不含图片、语音等原文件，完整备份请使用导出 ZIP。

## 开发与验证

```powershell
npm install
npm test          # 40 个自动化测试：周期、上下文、DeepSeek Mock、归档、导入、微信本机解析、空工作区、同步/备份、稳定性与回归
npm run build     # Vite renderer + esbuild main/preload
npm run dist      # NSIS 安装包 + 便携版
npm run dist:mac  # 仅在 macOS 上：Intel + Apple Silicon 通用 DMG 与 ZIP
```

本次交付已验证：

- TypeScript 严格检查、Vite 生产构建、40 项测试全部通过；
- Mock DeepSeek 服务端到端测试（总结、问答、回复、单个聊天的增量总结、敏感信息隐藏、已有结果复用）；
- 归档 ZIP 导出/回导与图片、语音、文件还原；
- Playwright Electron 界面的 7 个页面、生成总结、修改待办状态、更新聊天总结、回复建议、原始消息弹窗、提问、导出与深色主题；
- 并发重复请求、重复导入、损坏工作区恢复、8,000 条消息的一天、210 轮连续更新、渲染进程崩溃自动恢复；
- 独立复核后的回归测试：提示词脱敏、消息 ID 精确覆盖、旧消息补录、超长聊天全部分段处理、严格的备份结构校验、缺失主文件从备份恢复；
- 真实微信 4.2 本机数据库端到端测试：密钥提取、SQLCipher 解密、最近 30 天 111 个聊天 / 约 3.4 万条消息读取、按范围和聊天筛选、预览、本人识别、从空工作区导入与聊天页面渲染；
- 统一圆角控件回归：设置页模型输入、全部下拉菜单、开始/结束日期、自定义报告日期、待办状态下拉、导入身份选择；页面不再遗留原生 `select` / `datalist` / 日期输入 / 音频控件；
- 深色标题栏：切换主题时同步更新 Windows 原生窗口按钮区域颜色，已截图确认不再出现浅色缺口；
- 默认空工作区：首次启动为 0 聊天、0 消息；重启后仍为空；只有点击「导入示例数据」才载入 515 条示例消息，并保留「示例」标记；
- 微信历史范围与人群筛选：日期预设/自定义范围、搜索并只导入指定的联系人/群、全部历史比 30 天读取到更多消息；
- 微信新消息自动同步：重启后丢失消息的已导入聊天能自动轮询补回，发出去的和收到的消息都能识别，第二轮轮询不重复追加；同步结果自动写入工作区并刷新自动备份；
- 最小化到托盘：最小化后窗口隐藏、进程继续运行，托盘/再次双击快捷方式可恢复；关闭窗口仍正常退出；
- 自动备份：每次 `save()` 同步刷新 `workspace.backup.json`；旧版自动示例和真实备份的迁移不会丢真实记录；
- 静默安装与安装后版本冒烟、Electron 44 打包产物。

> macOS 构建结果：GitHub Actions 的 `macos-15-intel` runner 已跑通 `npm ci`、40 项测试、Vite 构建、universal 打包和 DMG/ZIP 上传（[macOS 构建 job 158623558503](https://github.com/lewis5499/shiyu-chat-assistant/actions/runs/51344373146/job/158623558503)）。已下载并核对 DMG/ZIP 的 SHA-256，确认 ZIP 内是 `拾语.app` 通用二进制（x64 + arm64）且包含图标与资源；DMG 含 UDIF 尾标识。**未签名、未公证、未在真实 Mac 上人工启动**，首次打开需右键 → 打开。直接读取 Windows 微信本机库和自动同步仅 Windows 4.x 支持；Mac 版请用「选择文件」导入。详见 [docs/MACOS_BUILD.md](docs/MACOS_BUILD.md) 与 [docs/RELEASE_CHECKSUMS-mac.txt](docs/RELEASE_CHECKSUMS-mac.txt)。

详见 [docs/TEST_REPORT.md](docs/TEST_REPORT.md)。

## 项目结构

```text
src/
  shared/       类型、周期计算、Markdown 格式化
  main/         主进程：数据存储、本地分析、DeepSeek、导入、归档、Electron 入口
    engine/     本地统计/摘要/检索/抽取
  renderer/     React + TypeScript 桌面 UI
scripts/       构建、图标、示例媒体、自动化 QA
.github/       macOS 构建工作流（需要推送到 GitHub 后手动运行）
tests/          Vitest 单元与集成测试
docs/          调研、用户指南、测试报告与截图
resources/     示例图片、语音、文档
build/         应用图标与安装器资源
release/       安装包、便携版、解压版
tools/         本机微信密钥提取脚本（MIT，随包附带）
```

## 开源致谢与边界

功能研究与格式兼容参考了 [WeLink](https://github.com/runzhliu/welink)、[WeChatMsg](https://github.com/LC044/WeChatMsg)、[QQ Chat Exporter](https://github.com/shuakami/qq-chat-exporter) 与 [ChatLab](https://chatlab.fun/)。本机微信读取使用的 [wcdb-key-tool](https://github.com/TANGandXUE/wcdb-key-tool) 采用 MIT 许可，原 README 与 LICENSE 保留在 `tools/wechat-local/`；其余功能为独立实现。界面原则来自用户指定的本机管线仪/测斜仪 Electron 项目。

*请只处理你本人或已获明确授权访问的聊天记录。AI 生成内容可能出错，请以原始消息为准。*
