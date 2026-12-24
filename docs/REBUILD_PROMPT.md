# 拾语 ShiYu · 从零到一完整重建 Prompt

> 使用方式：把本文件从下一行开始的内容**整篇**作为一条 prompt，发给一个能读写本机文件、运行终端与浏览器的 AI 编程代理（如 Claude Code、Codex、Cursor、DSH 等）。它不需要看到原项目或原对话，就能从空目录做出「拾语 ShiYu」的完整 Windows + macOS 桌面应用。
>
> 版权与作者：lewis5499（个人独立开发）。本项目与任何机构、学校无关。界面参考本机管线仪/测斜仪 Electron 项目仅用于交互与视觉研究。

---

你是一名资深 Electron + React + TypeScript 桌面应用工程师，同时熟悉本地优先（local-first）数据产品、AI 长文本记忆系统、Web 隐私安全、Windows 与 macOS 打包。请从**空目录**开始，从零到一实现一个可以日常使用的桌面应用「**拾语 ShiYu**」：本地优先的 QQ / 微信聊天总结、个人记忆、自我画像与工作进展助手。

请先读完整份需求，做一份实现计划，按阶段编码、持续自测，最后交付可安装包、源码、测试、文档和校验值。不要只写脚手架或伪代码；要做出能打开、能导入、能真实调用 DeepSeek / 本机 Ollama、能保存、能导出、能打包的成品。

---

## 1. 产品目标与硬性原则

1. **本地优先、隐私第一**：聊天记录、总结、长期记忆、报告、任务、画像、设置（除 API Key 加密保存外）都保存在本机；没有账号体系、没有云端同步、没有遥测。
2. **AI 只在用户手动操作时调用**：总结、纠偏、导图、画像、回复、提问、周期总结等所有 AI 功能，必须由用户点击对应按钮或发送反馈才调用模型；自动同步新消息、启动、切换聊天、打开/关闭对话或弹窗、只输入文字都**不得**调用 AI，也不得自动分析历史。界面必须用自然的中文短句说明这一点以及哪些操作消耗 token。
3. **不替用户发消息**：回复建议只生成可复制草稿，永不自动发送任何微信/QQ 消息。
4. **说话有依据、可追溯**：AI 生成内容必须尽量带原始消息 ID 的引用；点击引用可打开原消息和前后文；找不到证据的内容不许编造，数字与统计由本机计算，不交给模型改写。
5. **个人独立开发署名**：作者 lewis5499；版权文案采用「© 2026 lewis5499. All rights reserved.」；界面、安装包属性、README、LICENSE、macOS 关于面板都不得写 i2Nav、WHU、武汉大学或学校；明确「个人独立开发，与任何机构或学校无关」。第三方开源组件保留各自许可证。
6. **界面要有辨识度**：苹果式圆角窗口外壳 + 测斜仪/管线仪那种克制的工业感玻璃面板；浅色与深色主题都精致；不用原生 `select`、`datalist`、日期输入框、音频控件，全部使用自定义圆角控件。
7. **长聊天必须能跑完**：几万条消息的单个聊天不能因为一次 prompt 太长而报错；要自动分段、逐段摘要、合并去重、最终汇总并实时显示进度。
8. **Windows 为完整目标**；macOS 版能构建、能用文件导入和全部 AI/总结/导出能力（本机微信读取与自动同步仅 Windows）。Mac 未签名/未公证时明确写清 Gatekeeper 打开方式；Mac 不做假体验收声明。
9. **不能把真实聊天、真实姓名、API Key、微信 wxid 写进 git、日志、文档截图或测试**。所有测试都用合成数据或虚构示例。
10. **可维护**：TypeScript 严格通过；关键逻辑有自动化测试；重要边界写进文档；错误必须显式提示且不得覆盖旧数据。

---

## 2. 技术栈与工程骨架

- Electron 44.x（`contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`，preload 用 `contextBridge` 暴露 `window.shiyu`；主进程不直接开 `nodeIntegration`）。
- React 19 + TypeScript + Vite 6（renderer），esbuild 构建主进程/preload 为 CJS；**纯手写 CSS**，不引入 Tailwind/AntD/MUI；图标用 `lucide-react`。
- 本地存储：JSON 文件，不引入数据库。数据目录默认 `app.getPath('appData')/ShiYu`（Windows）或对应 macOS 路径；支持 `SHIYU_DATA_DIR`、`SHIYU_USER_DATA_DIR` 环境变量覆盖（用于测试与兼容模式）。**userData 路径必须是 ASCII**（用 `ShiYu`，不要用中文 productName），避免 Windows 本地化与 Electron profile 问题。
- 构建：`npm run build`（vite build renderer + esbuild main/preload）；`npm run dist`（Windows NSIS + Portable + unpacked ZIP）；`npm run dist:mac`；`npm test`（vitest）。
- 关键脚本：`scripts/package-assets.mjs` 更新 `docs/RELEASE_CHECKSUMS.txt`、解压版 zip；`scripts/package-mac.mjs` 生成 macOS 校验；`.github/workflows/build-macos.yml`（`workflow_dispatch`，`runs-on: macos-15-intel`，`npx electron-builder --mac --universal --publish never`，上传 artifact `ShiYu-macOS`）；`.github/workflows/publish-macos-preview.yml` 把 artifact 挂到 `v1.0.0-mac-unsigned` Release。
- `electron-builder.yml`：`appId: com.shiyu.chatassistant`、`productName: 拾语`、`author: lewis5499`、`copyright: Copyright © 2026 lewis5499. All rights reserved.`；Windows 目标 `nsis`（建议 per-user 安装，可自定义目录、创建开始菜单与桌面快捷方式）与 `portable`；macOS `dmg` + `zip`、universal（x64 + arm64）、`hardenedRuntime` 可配置但未签名构建需可运行；资源带 `build/icon.ico`、`build/icon.icns`、`build/icon.png`。不要要求签名证书才能构建（`CSC_IDENTITY_AUTO_DISCOVERY=false` 时可出未签名包）。
- 仓库建议结构：

```text
src/
  shared/        types.ts, periods.ts, coverage.ts, reportFormat.ts, memoryMap.ts
  main/          main.ts, preload.ts, store.ts, intelligence.ts, deepseek.ts,
                 reporting.ts, memoryMapAI.ts, selfPortraitAI.ts, archive.ts,
                 importer.ts, seed.ts, wechatLocal.ts, engine/
  renderer/      App.tsx, context.tsx, components.tsx, controls.tsx, charts.tsx,
                 styles.css, layout/Sidebar.tsx, pages/*.tsx, modals/*.tsx
scripts/         build/icons/demo/QA 脚本
tests/           vitest 单元与集成测试
docs/            README 相关文档、用户指南、测试报告、macOS 构建说明、截图、校验值
resources/       虚构示例媒体
build/           图标与安装器资源
tools/wechat-local/   wcdb-key-tool（保留其 README/LICENSE）
```

- 依赖保持精简：`react`、`react-dom`、`lucide-react`、`@fontsource-variable/manrope`、`adm-zip`、`iconv-lite`、`node-html-parser`、`electron`、`electron-builder`、`vite`、`@vitejs/plugin-react`、`esbuild`、`vitest`、`playwright`、`typescript` 等。测试用 Playwright 连 Electron 的 CDP 端口，不引入重量级测试框架。

---

## 3. 视觉与交互系统（必须做到像成品，不是默认后台）

### 3.1 窗口外壳（苹果式圆角 + 管线仪/测斜仪工业玻璃感）

- 主窗口：`width:1480, height:940, minWidth:1180, minHeight:760`，`frame:false`、`transparent:true`、`backgroundColor:'#00000000'`、`hasShadow:true`、`roundedCorners:true`；页面 `html/body/#root` 背景透明。
- 外壳：`.app-frame` 四周留 `10px` 透明阴影区，`border-radius:22px`、`overflow:hidden`、细边线与柔和投影；最大化时通过 `data-window-maximized="true"` 切为 `margin:0; width:100%; height:100dvh; border-radius:0; box-shadow:none`，`body` 补主题底色。启动 splash 也要有同样的圆角外边距。
- 标题栏（46px）：左侧 **macOS 风格红黄绿三个交通灯**（关闭 `#ff5f57`、最小化 `#febc2e`、最大化 `#28c840`，12px 圆点，悬停显示符号）；关闭 = 正常退出，最小化 = 隐藏到托盘（原 `win.minimize()` 触发 `minimize` 事件，事件里隐藏窗口并移除任务栏；进程与自动同步继续运行），最大化/还原；双击标题栏空白也切换最大化。右侧保留「数据保存在本机」状态点和浅/深主题切换按钮。
- 无边框窗口通过 IPC：`window:minimize`、`window:toggle-maximize`、`window:close`、`window:state`（返回 `{maximized, fullscreen, minimized, visible, tray}`）；preload 暴露相应方法；渲染进程监听 `resize` 同步最大化样式与按钮图标。
- 使用 `-webkit-app-region: drag` 在标题栏空白处拖动；所有按钮 `no-drag`。`electron-builder` 默认自带的原生窗口按钮不要用；`setTitleBarOverlay` 不再调用。macOS `app.setAboutPanelOptions` 写入与 Windows 相同的版权、Author 文案。
- 主题：CSS 变量两套；浅色冷蓝灰中性色 + 单一主蓝 `#3678ee`；深色深海军蓝 + 更亮功能蓝；支持 `prefers-color-scheme` 初始值 + 手动切换，持久化到本地设置或 localStorage。所有面板、卡片、按钮、输入、标签、气泡都遵循 18/16/14/13/12px 圆角体系。字体 `Manrope` + 系统中文回退（`-apple-system`、`SF Pro`、`PingFang SC`、`Microsoft YaHei`）；字阶紧凑：14/13/12/11px，10px 仅用于元信息。

### 3.2 全局布局

- 左侧 74px 图标导航条（`rail`）：首页、总结、待办、聊天、成长、提问、导出、设置；当前项高亮胶囊；底部有「数据保存在本机」/ AI 提醒。
- 聊天页左侧为聊天列表（搜索、全部/工作/私人筛选、工作/私人分组、头像、平台徽标、未总结数量小圆点）；主区 4 个标签：聊天记录 / 聊天总结 / **记忆导图** / 统计分析；右栏为聊天上下文（摘要、关于你、长期记忆、常聊话题、人工纠偏、纠偏按钮）。
- 卡片用 `--panel`、`--panel-strong`、`--line`、`--shadow` 等变量；圆角 16–22px；边框 1px；投影轻；不用夸张渐变和大重色块；内容密度高但呼吸感够。
- 所有交互控件必须是自定义圆角控件（`ComboInput`、`SelectMenu`、`Calendar` 等），**不得**出现原生 `<select>`、`datalist`、`type=date`、`<audio>`；页面截图与自动化 QA 需验证 `native controls on chat: 0`。
- 导航文案用自然中文，避免空泛 AI 味、口号、生造词；空状态说明下一步做什么，不要堆无用小字。
- 响应式：在 1180×760 仍可用；窄窗口下侧栏/卡片可收缩；有滚动区域避免整页横向溢出。

### 3.3 关键页 / 组件

- **首页**：四个统计（今日消息、活跃聊天、待办、情绪温度/估算）；今日简报卡（生成/查看）；今日重点；下一件要做；近 7 天消息面积/折线图；今日话题环图/情绪条；空工作区引导「从本机微信读取 / 选择文件 / 导入示例数据」；所有真实数据为空时不自动生成示例。
- **周期总结 Reports**：日报/周报/月报/年报/自定义起止；范围（所有/工作/私人/单聊天）；生成/更新/重写逻辑；报告库、报告明细、Markdown/文本导出、证据回看。
- **工作进展 Work**：按状态分组（待处理/进行中/遇到阻碍/已完成），完成率与紧迫统计；点击状态可换成自定义胶囊菜单；点原文打开证据弹窗。
- **聊天 Chats**：时间线虚拟滚动/分段加载、图片预览空状态、发送者气泡左右布局、日期分隔、重点定位；4 个标签；「回复建议」抽屉；「纠偏」AI 对话弹窗；总结进度条。
- **成长 Growth**：跨聊天自我画像页（详见 6.5）。
- **提问 Ask**：选择时间范围与聊天范围，提问，引用来源，点引用回原文；追问；历史记录；本地与 AI 两种模式清晰标识。
- **导出与导入 Export**：导出范围、媒体/报告选项、ZIP 生成；文件导入/归档回导；导出记录。
- **设置 Settings**：AI 模型设置（DeepSeek / 本机 Ollama 两个 provider tab）；数据目录、示例、备份/恢复、「清空拾语数据」（只清拾语副本、不影响微信/QQ 原始数据，确认文案写清边界与不可撤销）；微信自动同步开关；关于卡（版本、个人独立开发、版权、Author）。设置保存后「保存并测试连接」显示结果。

### 3.4 版权署名（精确要求）

- 设置页关于卡：
  - 标题：`拾语 ShiYu`
  - `版本 1.0.0 · 个人独立开发`
  - `© 2026 lewis5499. All rights reserved.`
  - `Author: lewis5499 · 与任何机构或学校无关`
- `electron-builder.yml`：`copyright: Copyright © 2026 lewis5499. All rights reserved.`；`package.json`：`"author": "lewis5499"`；`LICENSE` 的 Copyright 行为 `Copyright (c) 2026 lewis5499`。
- macOS `app.setAboutPanelOptions` 的 `copyright`、`credits`、`authors` 与此一致；Windows 安装包/`ShiYu.exe` 的 VersionInfo 必须能看到 `CompanyName=lewis5499`、`LegalCopyright=Copyright © 2026 lewis5499. All rights reserved.`。
- 文案风格参考管线仪（`© 持有者. All rights reserved.` + `Author(s): ...`），但作者只能是 lewis5499，**不得出现 i2Nav、WHU、武汉大学或学校**。界面/README 可写“界面参考本机管线仪/测斜仪项目，仅作研究，不存在合作、隶属或背书”。

---

## 4. 数据模型、存储与兼容

请用严格校验的 JSON 存储。核心类型（字段名尽量一致，便于后续演进）：

- `Workspace`：`version, demo, demoExplicit?, selfId, selfName, chats[], messages[], tasks[], contexts: Record<chatId, ChatContext>, digests[], reports[], questions[], exports[], wechatSync?, selfPortrait?, createdAt, updatedAt`。
- `Chat`：`id, platform('wechat'|'qq'|...), name, sourceUsername?, kind('private'|'group'), category?('work'|'personal'), color, description?, memberCount?, members?[]`。
- `Message`：`id, chatId, senderId, senderName, isSelf, timestamp, type('text'|'image'|'voice'|'video'|'file'|'sticker'|'link'|'location'|'system'|'other'), text, mediaRef?, mediaName?, mediaMime?, durationSec?`。稳定、可去重的消息 ID 极其重要（微信同步按它去重）。
- `Task`：`id, title, detail, status('todo'|'doing'|'blocked'|'done'), owner?, dueAt?, dueLabel?, project?, sourceMessageIds[], createdAt, updatedAt`。
- `ChatContext`：`chatId, coveredUntil, coveredMessageCount, coveredMessageIds?, rollingSummary, selfSummary?, facts: MemoryFact[], themes[], updatedAt, initialComplete, version, correctionNotes?: ChatCorrectionNote[], correctionTurns?: ChatCorrectionTurn[], memoryMap?: ChatMemoryMapDoc`。
  - `MemoryFact`：`id, text, kind('person'|'preference'|'event'|'topic'), addedAt, sourceMessageId?`。
  - `ChatCorrectionNote`：`id, text, createdAt`；`ChatCorrectionTurn`：`id, role('user'|'assistant'), text, createdAt`。
- `ChatDigest`：`id, chatId, createdAt, engine('local'|'deepseek'), mode('baseline'|'incremental'), fromTs, toTs, messageCount, headline, summary, selfSummary?, keyPoints[{title,detail,isNew,evidenceIds[]}], newTopics[], nextFocus[], sentimentLabel, temperature, evidenceIds[], editedAt?`。
- `ChatMemoryMapDoc`：`rootTitle, branches: MemoryMapNode[], generatedAt, model?, fromContextVersion?`；`MemoryMapNode`：`id, title, summary?, children?, evidenceIds?[]`（递归）。
- `SelfPortraitDoc`：`generatedAt, model?, sourceChatCount, sourceSummaryCount, headline, overview, traits[], strengths[], growthAreas[], relationships[{chat, otherIdentity, yourIdentity, dynamic}], communicationPatterns[], replyPlaybook{pauseSteps[], angles[{name,hint}], nextLines[{when,say,why?}], techniques[{name,how}], avoid[]}, practices[]`。
- `Report`：周期、范围、版本、`engine, model?`、概览/要点/工作进展/趋势/话题/情绪/原话等；`QAEntry`（问题、回答、引用消息、scope、followUp）；`ExportRecord`；`WechatSyncState`（enabled、dbDir、accountName、chatUsernames、cursorMs、lastSyncAt/Error、signatures）。
- `SettingsStored`：`provider?: 'deepseek'|'ollama', baseUrl, model, ollamaBaseUrl?, ollamaModel?, apiKeyEnc?, maskBeforeSend`；`SettingsPublic` 暴露 `provider, baseUrl, model, ollamaBaseUrl, ollamaModel, hasKey, aiReady, keyHint, maskBeforeSend`。默认 `provider:'deepseek'`、`baseUrl:'https://api.deepseek.com'`、`model:'deepseek-flash'`、`ollamaBaseUrl:'http://127.0.0.1:11434'`、`ollamaModel:'qwen3:8b'`、`maskBeforeSend:true`。旧 `deepseek-chat → deepseek-flash`、`deepseek-reasoner → deepseek-v4-pro` 自动迁移；旧文件没有的新字段用默认值。
- 存储：原子写（临时文件 + rename）；每次 `save()` 同步写 `workspace.backup.json`；主文件损坏时尝试备份并保留 `.broken-<时间>`；缺主文件可从备份恢复；`validateWorkspace` 严格验证所有数组/字段/可选新字段，拒绝非法结构，但必须兼容旧数据（缺 `coveredMessageIds`、无 `selfSummary`、无 `correctionNotes`、无 `memoryMap/selfPortrait`、旧 `wechatSync` 等都能读）。`normalizeWorkspace` 补齐空数组；未知可选字段不要丢失（如生成 summary 后保留 `memoryMap`、correction 字段）。
- 数据上限/防膨胀：摘要/证据数量有上限；digest 历史不能无限增长（`capWorkspaceDigests`，建议按聊天保留最近 N 条但保留最新）；rollingSummary 约 2400–3000 字；facts 约 24–30 条；correctionTurns 最多 40，notes 最多 30；memoryMap 最多约 140 节点、深度 ≤5、每层 ≤8 子节点；自我画像最多 10 个聊天来源。
- 所有数据示例、测试、截图必须虚构；不要在仓库里出现真实聊天/真实姓名/wxid/API Key。
- **「清空拾语数据 / clearAll」的边界**：只清空拾语自己的 `workspace.json` 内容、清空拾语 `media/` 里复制进来的媒体、用 `save()` 把 `workspace.backup.json` 覆盖为空工作区；保留 `settings.json`（provider/API Key/模型）与外部文件。**绝对不能读取、删除或修改微信客户端/微信数据库（`xwechat_files`）、QQ 原始记录、手机记录或用户已导出到其他目录的 ZIP/文件。** `workspace:clear` 处理里调用 `clearAll()` 后只 `restartWechatAutoSync()`（新工作区没有 `wechatSync`，自动同步因此停止）。设置页确认文案必须明确：“只会删除拾语自己保存的副本……不会删除或修改微信/QQ 的原始聊天记录和微信数据库文件，也不会删除你已导出到别处的归档 ZIP”；操作不可撤销，建议先备份。写一条自动化测试：构造拾语工作区+复制媒体+Ollama 设置+外部 sentinel 微信数据库/导出 ZIP，调用 `clearAll()` 后断言工作区/备份/拾语媒体清空、设置保留、外部文件逐字节未变、`validateWorkspace` 通过。

---

## 5. 导入、导出与本地数据

### 5.1 文件导入（Windows + macOS）

支持：拾语归档 ZIP 回导；ChatLab JSON/JSONL；QQ Chat Exporter v6 单文件 JSON；微信/QQ TXT（`YYYY-MM-DD HH:mm:ss 发送者：内容`、常见变体、多行正文、`[图片]/[语音]/[文件: xxx]` 占位）；CSV（含时间/发送者/内容列，中英文表头）；HTML（可见文本解析）；通用 JSON `messages:[{sender,timestamp,text,type}]`。

- 流程：选择文件 → 解析预览（聊天数、消息数、时间范围、发送者）→ 让用户确认「我」的身份（自动推荐自己）→ 选择「合并导入」或「替换并导入」；替换需二次确认；导入前可靠备份。
- 媒体：归档 ZIP 内含 `01_文字记录`、`02_图片`、`03_语音`、`04_视频`、`05_文件`、`06_表情`、`07_链接`、`08_位置`、`09_系统消息`、`10_其他`、`11_AI总结` 时，按相对路径还原 `mediaRef`，通过安全自定义协议 `shiyu-media://` 提供本地图片/音频；图片可点开大图；无媒体显示清晰空状态。导出 ZIP 要能再次回导。
- 导出：按聊天/时间/分类筛选，生成完整 ZIP + `00_归档总览.md`、`索引/消息明细.csv`、`索引/媒体附件.csv`、`索引/会话列表.csv`、`分类统计.json`、`11_AI总结/`（报告、工作台账）；`zip` 体积、条数、缺失附件记录；文件名含时间戳；导出记录可打开所在目录。

### 5.2 本机微信 4.x（仅 Windows）与自动同步

- 用 `tools/wechat-local/` 随包附带的 `wcdb-key-tool`（MIT，保留 README/LICENSE；从运行中的微信进程读取数据库密钥；不修改微信、不联网）。需本机 Python 3.10+；`xwechat_files/<账号>/db_storage` 路径自动发现；微信必须运行。
- 支持范围：最近 30/90/365 天、全部历史、自定义日期；列出聊天可搜索、多选、全选、清空；支持选择发送者/本人身份（自定义下拉，不用原生 select）；预览后导入或合并导入。
- **限制要诚实**：微信 4.x 图片是加密 `.dat`（V2 AES-128-ECB + XOR，需进程内存图片密钥），当前**不**提取图片密钥、不解密原图；导入记录只保留 `[图片]` 占位（`type=image, text='[图片]'`，无 mediaRef）；聊天占位、预览空状态、导入弹窗都说明。要看原图需用含 `02_图片` 的导出 ZIP 回导。语音等媒体同理仅占位。不要把「本机微信读取」说成支持图片。
- 自动同步：导入本机微信后记录要同步的聊天；每 5 秒轮询（可暂停）；只补已导入的聊天；**发出去的和收到的**都同步；稳定 ID 去重（不能重复追加）；`workspace.json` 自动保存 + 备份；记录 cursorMs、lastSyncAt、lastError、数据库 signatures；微信未运行/Python 缺失/账号切换时保留当前数据并显示错误，恢复后重试；通知渲染进程 `workspace:changed`；重启后能补回丢失消息。重新导入/替换数据时正确重建同步状态。
- macOS 不提供本机微信读取/自动同步；用文件导入；UI 不显示该卡片。

---

## 6. AI 能力：模型、Prompt 与精确行为

### 6.1 Provider 与密钥

- **设置页**：AI 模型设置，两个 provider tab（DeepSeek API / 本机 Ollama），保存+测试连接。DeepSeek：API Key（安全存储加密；`safeStorage` 可用时用它；不可用退化为本地 base64 并明确说明）、Base URL、模型 ComboInput（`deepseek-flash` 默认 / `deepseek-v4-pro`；旧名迁移）。Ollama：地址、模型、读取本机模型（`GET /api/tags` 并显示胶囊可点选）、测试连接（校验连通 + 模型已安装，缺模型提示 `ollama pull X`）。`settings:save` 校验 URL 与模型；`aiReady = provider==='ollama' || hasKey`；所有 UI 的“已配置/AI 可用”判断用 `aiReady`，不能再只看 `hasKey`。
- **DeepSeek 请求**：官方接口 `POST {baseUrl}/chat/completions`，Bearer Key；`deepseek-flash` → `thinking:{type:'disabled'}`、temperature、`max_tokens`（默认 4096，可按调用给 8192）、`response_format:{type:'json_object'}`（JSON 任务）；`deepseek-v4-pro` → `thinking:{type:'enabled'}`、不设 max_tokens/temperature、JSON format；其他自定义模型保持旧逻辑（`reasoner` 不设 temperature/max_tokens；其他 temp+max_tokens+JSON format，若网关 400 提到 response_format 则去掉重试一次）。空 content 且 `finish_reason=length` 要明确报长度错误。
- **Ollama 请求**：`provider==='ollama'` 走原生 `POST {base}/api/chat`，`stream:false`、`format:'json'`（结构化调用）、`think:false`、`options:{temperature, num_ctx:32768, num_predict:maxTokens?}`，读取 `message.content`；若旧版 Ollama 或非思考模型因 `think` 返回 400（unknown field/unexpected），自动去掉 `think` 重试一次。错误须区分：无法连接（Ollama 未启动/地址错，给出 `ollama serve` 提示）、模型不存在（提示 `ollama pull <model>`）、超时（模型加载/太慢）、内存不足、输出长度不足。`GET /api/tags` 用于模型列表/连接测试。Ollama 路径不发送 API Key、不发云端；`aiConfig()` 在 Ollama 下即使没有 DeepSeek Key 也返回配置并设置较长超时（约 10 分钟）。
- **本地长上下文参数**：官方 DeepSeek 长聊天分段 45,000 字符/段、最多 3 段并发、总分段上限 600、直读阈值 22,000 字符、合并预算 42,000 字符；Ollama 自动改为 10,000 字符/段、7,000 字符直读、串行（并发 1）、摘要预算/合并 12,000 字符。地图/自我画像 prompt 也按输入规模控制长度。
- **脱敏**：`maskBeforeSend` 默认开；发送前把手机号（`138****5678`）、邮箱（`z***@example.com`）、18 位身份证号（前 4 后 3）、16–19 位银行卡号（前 4 后 4）替换为星号；所有 prompt 字段（包括旧摘要、事实、发送者、聊天名、报告旧文本、引用原话）都要走同一脱敏；本地原始数据不变。Key 绝不打印/写日志/进文档。
- **人工触发清单**：总结按钮、发送纠偏反馈、AI 生成/重新生成导图、AI 展开导图叶子、AI 生成自我画像、回复建议按钮、提问、生成周期 AI 总结。除此之外（自动同步、启动、切换聊天、打开/关闭纠偏或导图、输入文字、保存设置）不得调用任何模型。界面到处有明确 token 提示，但不要每屏重复打扰。

### 6.2 聊天总结：长聊天 map/reduce 与「关于你」

- 模式：第一次 = baseline（覆盖全部历史）；有 `initialComplete` 且已覆盖 = incremental（只读新消息）；没有新消息返回 `unchanged:true`；本地与 AI 两种引擎；AI 结果 `engine:'deepseek'`（无论实际是 DeepSeek 还是 Ollama，UI 用 provider 区分显示）。进度事件 `ChatSummaryProgress {chatId, stage:'chunk'|'merge'|'final', current, total}` 通过 IPC `chat:summary-progress` 推给渲染；按钮显示「分段阅读 x/y」「合并摘要 x/y」「整理最终摘要…」。
- 长聊天：按时间顺序把消息格式化成带 `[messageId]` 的文本行，超过直读阈值就分块（对超长单条保留开头与 ID，不能直接丢 ID）；每块用**会话记忆 prompt**产出 `ChatSegmentDigest`：`overview, facts[{text,kind,evidenceIds}], events[{text,evidenceIds}], topics[], highlights[{text,evidenceId}], signals[], selfNotes[]`（selfNotes 专门记录“用户本人”——聊天里 isSelf 的那一方）；evidence 必须来自该段输入 ID；最多 facts 8/events 6/topics 5/highlights 3/signals 4/selfNotes 5；每段摘要大小有上限。map 阶段固定用 `deepseek-flash`（官方模型时；Ollama 用其配置模型），3 并发；减少阶段按 JSON 字符预算分批（42k/12k）用 merge prompt 合并去重，最多 6 轮，保证最终 transcript 在预算内。最终用用户所选模型汇总（官方模型时可切 Pro；Ollama 用本地模型）。
- 最终输出 JSON：`headline, summary(150–260字，必须同时写对方和“你”), selfSummary(100–220字，专门写“你”的近况/想法/偏好/计划/情绪/角色), keyPoints[{title,detail,isNew,evidenceIds}], newTopics[], nextFocus[], facts[{text,kind,sourceMessageId}], themes[], rollingSummary, highlights[{text,messageId}]`。证据 ID 必须来自输入；最终 digest 的 keyPoints 无有效证据就丢弃；facts 合并去重（保留最近 ≤30）、themes ≤8、nextFocus ≤3；`selfSummary` 写入 digest 与 `context.selfSummary`（旧 summary 的 selfSummary 可保留）；`context.version` +1；`digest.editedAt` 为手动纠偏标记，不由普通总结设置；`capWorkspaceDigests` 防历史无限增长。
- **关于你**：分段 prompt 要有一节「用户本人」；merge 时保留/去重 selfNotes；最终 prompt 明确「summary 必须同时写对方和“你”」「没有 selfSummary 就从现有摘要/上下文提炼，不足不要编造」；旧上下文 `selfSummary` 出现在 prior；UI 在总结卡正文下与右栏「关于你」显示；没有时提示可手动总结或纠偏补上。本地摘要没有 selfSummary 时不要伪造。
- **人工纠偏最高优先级**：`context.correctionNotes` 的每条都要进入之后总结 prompt 的「用户人工纠偏 · 必须遵守」块，明确“与原文/旧摘要冲突时以用户纠偏为准，不得恢复用户已否定的说法”。prior 还要带旧 rollingSummary/selfSummary/近期 facts。
- **说话人归属（必须做，且要覆盖所有内置 prompt）**：用户反馈短句连续交替时容易把“我”和“她”对调。逐字聊天记录（总结/报告）与提问证据的每一行都必须由程序写入显式角色标签，例如 `[m_...] 12-24 09:31 | 会话 | 【本人（你）】显示名: 内容`、`【对方】显示名: 内容`、`【系统】`；不要只在本人行尾加“（本人）”。抽一个共享常量 `SPEAKER_ATTRIBUTION_RULES`（8 条硬规则）并注入：聊天分段摘要、跨段合并、最终总结、纠偏、周期报告及长报告分段摘要、提问、回复建议、记忆导图生成/展开、自我画像。规则必须包含：标签由程序按 isSelf 写入、优先于语气/称呼/主题；连续短消息逐行判断，绝不按句子长短、语气、称呼（宝宝/哥）、表情、主题或传统性别角色猜；摘要里的“你”只能是【本人（你）】、“对方/TA/她/他”只能是【对方】；selfNotes 与“关于你”只从本人行提取；引用/要点/事实需核对证据行标签；旧摘要/旧上下文与带标签原文冲突时以本次原文为准并改正旧错误，不复制旧错误；用户纠偏里“这句是我说的/你弄反了”最高优先并要连带改所有字段（不只改 reply）；不确定写“未明确/记录中未明确”，不猜。回复 prompt 额外写“要回应的是【对方】最后说的内容，styleSamples 全是你本人过去的话”；纠偏 prompt 要明确“反馈指出归属错了时，currentDigest/currentContext/facts/rollingSummary 所有相关归属一起改正”。测试要覆盖交替短句（如“嗯/好/明天见/好，晚安/晚安”）的逐行标签、规则块，以及总结/回复/提问证据/纠偏 prompt 均包含规则；同时文档声明这只是强约束不是 100% 保证，并告诉用户可用纠偏对话说“这句是我说的/你弄反了”。现有真实数据的 isSelf 标记是好的，不要改数据，只增强 prompt 与输入标签。
- 本地引擎：无 AI 也可总结（baseline/incremental、规则摘要+事实抽取+进度），保证不调用外网；本地摘要版本与证据合理；UI 不把本地规则伪装成 AI。长聊天在本地直接快速完成。
- 预算/性能：27,619 条真实消息曾实测约 54 段 + 3 次合并 + 1 次最终 ≈113 秒（Flash，3 段并发）；文档必须写清长聊天 AI 总结消耗 token 与时间；可用本地总结即时完成。

### 6.3 纠偏改成 AI 对话框（不是大表单）

- 入口：最新总结卡右上角、右栏「聊天上下文」标题旁「纠偏」；打开 Modal，标题「和 AI 对话纠偏」；顶部展示**当前总结**（标题、摘要、关于你）；中间为对话气泡（已有 `context.correctionTurns`，无历史时一条 AI 开场说明）；底部 textarea +「发送反馈」；Enter 发送、Shift+Enter 换行；发送中禁用关闭/输入；footer 提示“只有点发送反馈才会调用 AI 重写并保存；不发送不消耗 token”。
- 发送 `chat:correct-summary {chatId, message}`：读取当前 `chat`、`context`、最新 digest；prompt 带当前完整摘要/上下文/纠偏历史（最近 12 轮）/用户最新反馈；要求**重写所有字段**而不是追加备注：`reply(40–100字), headline, summary, selfSummary, keyPoints, newTopics, nextFocus, facts, themes, rollingSummary`；遵守纠偏、两边都写、不要编造、evidenceIds 只允许输入已有 ID；`temperature 0.2`。
- 成功后：`digest` 更新全部字段并设 `editedAt=now`；`context.version += 1`；`updatedAt=now`；`context.correctionNotes` 追加本次用户反馈（≤30）；`context.correctionTurns` 追加 user + assistant reply（≤40）；`workspace.updatedAt=now`；返回 `{workspace,digest,context,reply}`；`store.save()`。失败不能改动任何状态；若等待期间 workspace 被换对象则抛错不保存。渲染：乐观 user 气泡 → 成功后用服务端 turns 替换 → 预览更新；失败恢复输入与 turns 并显示错误。
- 未来手动总结继续使用 `correctionNotes`（最高优先级）；显示「已人工纠偏」徽标；右栏显示纠偏说明。每条反馈/回复保留；不自动调用。没有可用 AI（无 Key 且未选 Ollama）时给出清晰错误。

### 6.4 记忆导图（聊天页新标签）

- 数据来自已有摘要、关于你、长期记忆、话题、纠偏；**不把几万条原始消息发给 AI**。
- 本地基线（纯函数 `buildLocalMemoryMap`，不调用 AI）：至少 7 个一级维度：`时间主线`（按 digest 创建时间为阶段，下挂摘要要点/新话题/下次聊）、`事件主线`（keyPoints + facts kind=event）、`人物与关系`（facts person）、`关于你`（context/digest selfSummary 及分阶段关于你）、`偏好与习惯`（facts preference）、`话题脉络`（themes + newTopics + topic facts）、`后续跟进`（digest nextFocus）；有 correctionNotes 时加 `人工纠偏`。节点 `id` 稳定、可递归 children、保留 `evidenceIds`。空数据时有清晰空状态。
- UI：工具栏（标题、来源与节点计数、收起全部、AI 生成/重新生成），本地导图说明“本地整理、不调用 AI”，AI 导图说明“依据第 X 版摘要/长期记忆 · 时间 · N 维/M 节点”、叶子可 AI 展开、可重新生成。默认展开一级分支，其他层级点击展开/收起；节点卡有左侧层级缩进/连接线、维度配色（8 套 accent）、标题、摘要、子节点数量、证据 chip；节点展示不宜过长；无页面错误。
- `AI 生成细致导图`（手动 `chat:generate-memory-map`）：把当前 digests（最近最多 16 条，摘要/要点截断）、context（rollingSummary ≤1200、selfSummary ≤600、facts 最近 20、themes ≤10、correctionNotes 最近 8）发给模型；要求包含相同 7 维度（有纠偏可加第 8 个）：时间主线/事件主线/人物与关系/关于你/偏好与习惯/话题脉络/后续跟进；每个一级 2–4 个二级，有细节的二级下 1–3 个三级；总节点 35–65、每节点 title ≤20字 + summary 1–3句≤120字；`evidenceIds` 只能来自输入；correctionNotes 优先；只返回 JSON `{"rootTitle","branches":[{"title","summary","children":[{"title","summary","children":[...],"evidenceIds":[...]}]}]}`；`maxTokens:8192`、temp 0.2。服务端验证/清洗：最多 9 分支、每层 ≤8（可再收紧 6）、深度 ≤5、总节点 ≤140；空则报错；清洗后写入 `context.memoryMap = {rootTitle, branches, generatedAt, model, fromContextVersion}`，`validateWorkspace` 校验递归节点；`store.save()`。空结果/失败不能覆盖旧导图。
- `AI 再展开这一支`：只在已生成 AI 导图的**叶子节点**（无 children）上显示，深度 <5；点击发 `chat:expand-memory-map-node {chatId,nodeId}` → 带着从根到当前节点的路径、当前节点标题/摘要与压缩上下文；要求返回 2–4 个更细子节点（每个 title + 1–3 句 summary，可带 grandchildren 深度+1、evidenceIds 仅输入已有）；总新增 ≤12；节点校验后追加到该节点 children（id 稳定 `${nodeId}-e...`）；成功后刷新并展开父节点，保持已有内容；已有很多节点时提示重新生成；失败不修改；节点已有 children 时服务端拒绝。整页/单次调用都必须在 UI 写明手动、消耗 token。
- 刚纠偏或新增总结后，可重新生成纳入最新；如旧导图版本不是当前 context.version 可用小提示提醒。

### 6.5 自我画像 / 成长页（跨聊天）

- 主导航「成长」；标题「自我画像」，副标题"从多个聊天里看见自己：我在不同关系里是谁、做得好的地方、可以练习的地方，以及下一句可以怎么说。"
- 本地基线（无 AI、不调用）：汇总有总结/长期记忆的聊天；显示「我在不同关系里的样子」卡（聊天名、条数/版本/话题、该聊天的 `selfSummary`；没有时提示可总结或纠偏）、反复出现的话题云；「回复前先想 · 通用思考框架」：暂停步骤 5 条、8 个思考角度（先共情、先确认事实、表达感受与需要、给选择、明确边界、推迟决定、轻松化解、直接请求）、8 个思考技术（事实—感受—需要—请求、复述确认、先问再答、我句式、给选项不加替决定、把问题拆下一步、情绪与事实分栏、暂停与修复）；无内容时引导去聊天页手动总结。
- 手动 `AI 生成自我画像`（`growth:generate-portrait`）：从所有有总结的聊天里按消息量取最多 **10** 个，收集：聊天名、类型、消息数、总结数、context.selfSummary（或最新 digest.selfSummary）截断、rollingSummary 截断、最近 5 条 headline、最近 8 条 facts、6 个 themes、3 条 nextFocus、3 条纠偏备注；构造 source JSON（总聊天数、selfName 等）；不要超过本地 Ollama 上下文（约 20–30k 字符以内）；`maxTokens:8192`、temp 0.35；只返回 JSON：
  - `headline(≤20字), overview(150–260字), traits[{title,summary}], strengths[{title,summary,example}], growthAreas[{title,summary,example}], relationships[{chat,otherIdentity,yourIdentity,dynamic}], communicationPatterns[], replyPlaybook{pauseSteps[],angles[{name,hint}],nextLines[{when,say,why}],techniques[{name,how}],avoid[]}, practices[{title,summary,example}]`。
  - Prompt 要求：自我成长教练口吻，非暴力沟通/边界/反思性提问；不做心理诊断、不贴人格/病理标签、不教操控/冷暴力/试探；基于输入不编造、事实与推测区分（“可能/从现有总结看”）；尊重纠偏；温和指出行为、影响与替换做法；**两个身份**：对方是谁 + 在这段关系里的你是谁 + 互动模式；既看见做得好的，也看见可练习的；nextLines 要可直接说明天的对话，给场景/下一句/为什么；angles 与 techniques 给可操作的思考方法；practices 本周可做的小练习。清洗/数量上限：traits≤6, strengths≤5, growthAreas≤5, relationships≤8, patterns≤8, angles≤8, nextLines≤8, techniques≤8, avoid≤8, practices≤5；`validateWorkspace` 校验 `workspace.selfPortrait`。
- 保存并展示：hero 卡（`headline`、`overview`、来源聊天数、总结数、生成时间、模型、`AI 生成` 徽标）；各 section：两者关系卡（可跳转对应聊天）、做得好的地方、可以练习的地方、沟通与关系模式（traits + communicationPatterns）、回复前先想（pauseSteps/angles/techniques/avoid）、下一句怎么说、这周小练习、反复出现的话题、免责声明“不是心理诊断，不替你下结论，你比画像更了解自己”。生成后 toast「自我画像已生成（这次由你手动触发 AI）」。
- **过期判断**：只在出现新 summary（digest.createdAt）或人工纠偏（correctionNotes/correctionTurns.createdAt）时提示“有新总结或纠偏了，可重新生成”；生成/查看记忆导图或其他会让 context.updatedAt 变化但不改摘要/关于你的操作**不能**误报过期；用选中前 10 个聊天的总结数对比 `sourceSummaryCount`（不要拿全部总结数比较，否则聊天多时永远过期）。没有 AI 时按钮仍可提示错误；页面注明本地基线与 AI。
- 隐私：生成画像只发送上述压缩资料，不发送全部原始聊天；不发送 API Key；手动按钮才调用；生成失败不覆盖旧画像。

### 6.6 回复建议与思考角度

- 聊天页「回复建议」抽屉：展示对方最后一条消息、textarea「你想怎么说」、语气胶囊（简洁/温和/直接/幽默）、生成按钮（3 条）、隐私/引擎提示；不自动发消息；可复制。
- local fallback（无 AI）：3 条本地模板，带 rationale。
- AI：读取近期最多 36 条消息（带发送者/时间）、`rollingSummary`、`selfSummary`、latest `nextFocus`、用户风格样例（最近 20 条文本，isSelf，只学口吻不照抄事实）；prompt 明确 3 条回复采用**不同思考角度**（先共情、先确认事实、表达感受与边界、给选择、推迟决定、直接请求、轻松化解、别急着讲道理/别替对方做决定），每条返回 `text(10–90字, 可直接发送, 不编造时间地点承诺, 不替用户答应未授权的事), angle(≤30字: 采用角度), rationale(为什么这样回), avoid(这条最容易踩的坑)`。`temperature 0.6`；解析最多 3 条，空/失败 fallback local；`ReplyDraft` 的 `angle`、`avoid` 可选以兼容旧结果；UI 显示「思路：…」与「注意：…」。
- EngineBadge/toast/来源说明要按当前 provider 显示「本机 Ollama · qwen3:8b」或「DeepSeek」，不要用引擎字段直接把 Ollama 说成 DeepSeek。

### 6.7 向聊天提问 Ask

- 时间范围（今日/本周/本月/今年/自定义等）+ 聊天范围（全部/工作/私人/单聊天）；本地抽取检索证据（关键词/话题/引用）；有 AI 时把检索到的证据与问题交给模型回答并保留引用来源与 followUps；没有 AI 时只列相关原文与日期/发送者；问答历史保存；点引用打开原消息与前后文；问题/范围/引擎/provider 标识；重新提问/追问；不自动调用。

### 6.8 周期总结、待办与统计

- 周期总结：日报/周报/月报/年报/自定义；范围所有/工作/私人/单聊天；本地统计+规则叙事或 AI 叙事（数字由本机计算，AI 不改数字）；已有报告可增量合并或重写；报告字段概览、工作进展（完成/进行中/阻碍/待处理 + owner/due）、要点、变化、风险、趋势预测、话题关键词、情绪与沟通、原话摘录；`version, deltaCount, engine, model`；保留上一版并写原始消息来源；报告库与详情；导出 Markdown/复制；生成报告可生成本地 tasks（tasksFromProgress）并合并去重。
- 任务：状态 `todo/doing/blocked/done`，从聊天/报告抽取；工作进展页按状态分组、统计完成率与阻碍；点击状态换胶囊菜单；点原文打开证据；不自动更改外部任务。
- 统计：消息总数/平均字数/媒体数量；情绪用**本地关键词词表估算**：只统计真实文字消息，排除 `[图片]/[语音]/[视频]/[表情]` 等媒体占位；词表要覆盖常见口语积极/消极、否定/反话、WeChat 表情标签（如 `[微笑]`、`[流泪]`）；积极/中性/消极占比；情绪估算 0–100 + 标签；**UI 必须标「情绪估算」并注明“本地词表估算，只统计文字；反话、表情和上下文可能不准，仅看趋势”**；不冒充 AI 语义结论。图表：7 天消息面积/折线、24 小时活跃、话题环图、情绪条、温度迷你图；数字由本机算。

---

## 7. 关键主进程 / IPC / 安全实现

- `main.ts` 注册 `ipcMain.handle`：bootstrap、getWorkspace、generateSummary、summarizeChat、chat 进度事件、correct-summary、generate/expand memory-map、growth:generate-portrait、ask:send、reply:suggest、updateTask、archive/export、import pick/commit/cancel、wechat*、settings:save/test、ollama:list-models、window:*、workspace backup/restore/reset/clear、openExternal/openDataDir、media 协议等。使用 `registerWorkspaceHandler` 等统一包装，返回错误时给出可读中文；工作区在等待 AI 期间若被替换则不要保存旧对象结果（比较 `store.getWorkspace() !== ws` 抛冲突错误）。
- `main.ts` 的 `aiConfig()`：按 `settings.provider` 构造 `DeepSeekConfig`（`provider, baseUrl, model, apiKey, mask, timeoutMs, numCtx?`）；Ollama 不需要 key；DeepSeek 需要解密后的 key。
- 所有以 `'deepseek'` 为 Engine 的持久化字段只是“由 AI 生成”的兼容标记；实际 provider 由 settings 决定；UI 用 provider 显示。
- 单实例锁：第二次启动时恢复已有窗口（若隐藏到托盘则 show/restore/focus），不启动第二个实例。`window-all-closed` 非 macOS 退出；关闭按钮/托盘退出要彻底退出并清 timer。托盘：图标、菜单「显示拾语 / 隐藏到托盘 / 退出拾语」，点击/双击恢复；mac 隐藏 Dock（`app.dock.hide()/show()`）；最小化事件里隐藏到托盘；恢复时 show、focus、恢复 dock。
- 安全：`shell.openExternal` 仅 https/http；拦截 `will-navigate`/window.open；自定义 `shiyu-media://` 仅允许 media 目录内文件，防目录穿越；CSP 尽量收紧但保证 Vite dev/构建；不暴露 Node 给 renderer；密钥只走 IPC/主进程 safeStorage；日志绝不输出 key、原聊天、真实姓名。
- 窗口：1024→1480 宽；`ready-to-show` 再 show；开发/打包路径差异（`app.isPackaged`, `process.resourcesPath`）；`ELECTRON_RUN_AS_NODE` 环境变量在某些环境会干扰启动，测试脚本/说明里要提醒删除；`--no-sandbox` 只用于受限/测试兼容模式与 `启动拾语-兼容模式.cmd`，不影响安装版。
- 崩溃恢复：渲染进程 crash 自动重载窗口；主文件损坏、备份恢复、原子写入、有效备份校验。

---

## 8. 测试、QA 与验收

必须写并跑通自动化测试（约 48 项，8 个文件；全部合成数据）：
1. `tests/deepseek.test.ts`（~7）：DeepSeek 模型名/思考 payload、JSON、mock 总结/问答/回复、脱敏、模型迁移、错误；
2. `tests/engine.test.ts`（~8）：本地摘要/检索/回复/情绪口径；
3. `tests/archive-import.test.ts`（~5）：导出→回导、媒体、格式解析；
4. `tests/wechat-local.test.ts`（~3）：FTS、占位、身份、时间范围（用合成/脱敏 fixture，不能依赖真实微信数据）；
5. `tests/review-regressions.test.ts`（~9）：脱敏覆盖、覆盖区间、超长分段、引用、严格校验、备份恢复、纠偏对话（Mock AI 按反馈重写全部字段 + 纠偏进入下一轮总结 prompt）、清空数据只删拾语副本且不动外部微信/导出文件；
6. `tests/robustness.test.ts`（~11）：重复请求、坏工作区恢复、8,000 条一天、210 轮连续更新、渲染崩溃、上限/性能；
7. `tests/growth-map-ollama.test.ts`（~3）：本地导图多维、Mock AI 导图生成 + 叶子展开 + 后续 summary 保留 memoryMap、跨聊天自我画像全部字段/校验、Ollama 原生请求/模型/连接测试/旧版 think 回退/设置持久化。
8. `tests/speaker-attribution.test.ts`（2）：逐行【本人（你）】/【对方】标签、短句交替时的硬规则、总结/回复/纠偏/检索证据 prompt 均带说话人归属规则。
- 对最近功能必须有真实/近似端到端验证（Playwright 连 Electron CDP）：
  - Mock AI（本地 HTTP mock，OpenAI 兼容）跑纠偏对话：打开/输入时调用 0 次，发送后恰好 1 次；user+assistant 气泡；预览更新；关闭后卡片已人工纠偏/关于你；workspace 字段；无页面错误；
  - Mock AI 跑记忆导图：本地 7 分支、二级节点可点击增减；AI 生成后节点/维度正确；叶子 AI 再展开；增长页本地基线 + AI 画像全部 section、下一句卡、优势/盲点；全程手动调用次数正确；
  - 圆角外壳：计算样式 `border-radius=22px`、`margin=10px`、交通灯 3 个、最大化后 `maximized=true/radius=0/margin=0`、还原、最小化后 `getWindowState(): minimized=true, visible=false, tray=true`、再次启动恢复、无错误；
  - 设置 provider 切换、读取本机模型、连接成功提示、bootstrap settings 持久化；
  - `qa-controls.cjs` 自定义控件/无原生控件、`qa-flows.cjs` 页面流程、`qa-screens.cjs` 截图、`qa-empty.cjs` 空工作区/示例导入（示例消息随当前时间生成 400–700，午夜后与刷新前一致；不要硬编码 515）。
- **Windows 真实 Ollama 验收**（如目标机器安装 Ollama；这是必须实测的）：本机 `qwen3:8b`（5.2GB）或等价小模型，`ollama list`、`http://127.0.0.1:11434/api/tags`；设置切到本机 Ollama → 读取本机模型 → 选 qwen3:8b → 保存并测试连接（成功）；用真实模型至少跑通：回复建议（约 10–20 秒，3 条带思路/注意）、记忆导图（约 40–60 秒，7 个维度/约 30 节点）；记录耗时、无错误；测试用数据副本，不动真实工作区。预期参考结果（不是硬编码）：回复 11 秒、导图 46 秒/7 维/30 节点。
- **macOS**：不要求在真实 Mac 上测 Ollama（按用户要求）；GitHub Actions macOS runner 跑 `npm ci` + 48 项测试 + build + universal DMG/ZIP；下载校验 SHA-256、检查 `.app` 内 Mach-O universal、icon、Info.plist 等；明确未签名/未公证、未真机人工验收。
- 验收清单：空白启动成立；导入→总结→纠偏→导图→画像→回复→提问→导出→重导入全链路；自动同步不乱调 AI；所有 AI 手动触发；无真实数据泄露；无原生控件；主题/最大化/最小化；错误不覆盖旧数据；关闭/重启持久化；两个 provider 都能用；Windows 与 Mac 构建通过。

---

## 9. 打包、发布与交付

- `npm run dist` 产出：`release/ShiYu-Setup-1.0.0.exe`、`release/ShiYu-Portable-1.0.0.exe`、`release/win-unpacked` ZIP（`ShiYu-win-unpacked-v1.0.0.zip`）；`scripts/package-assets.mjs` 更新 `docs/RELEASE_CHECKSUMS.txt`（SHA-256 + 文件名）。把 release 资源、docs 与 Windows ZIP 同步；构建前清 `tools/wechat-local/__pycache__`，确保 ZIP 不含 workspace / QA / profile / 真实数据。
- 版本信息：`CompanyName=lewis5499`、`LegalCopyright=Copyright © 2026 lewis5499. All rights reserved.`、`ProductName=拾语`、`FileVersion=1.0.0`。
- macOS：GitHub Actions `build-macos.yml`（macos-15-intel）产出 `ShiYu-macOS` artifact；`publish-macos-preview.yml` 挂到 `v1.0.0-mac-unsigned`；Release assets 应有 DMG（~233MB）、ZIP（~225MB）、`RELEASE_CHECKSUMS-mac.txt`；下载 DMG 核对 SHA-256；本地 `release/`、`deliverables/`、`docs/RELEASE_CHECKSUMS-mac.txt` 保持一致（ZIP 可只在 Release）。DMG 首次打开说明：右键→打开/系统设置仍要打开；未签名未公证。
- Git：所有改动提交并 push main；`git fetch` 确认 no ahead/behind，工作树干净；文档/校验值与实际包一致；不要提交 release/ 等大二进制到 git（按 .gitignore），但提供 checksums 与下载链接；最后把 release setup、DMG、checksums、source zip（`git archive`）放 deliverable 并 present。
- 文档：README（功能、快速使用、隐私、作者与版权、macOS 说明、验证记录），`docs/USER_GUIDE.md`，`docs/TEST_REPORT.md`（含真实测试数字与边界），`docs/MACOS_BUILD.md`，`docs/RESEARCH_AND_UI.md`，`docs/REBUILD_PROMPT.md`（本 prompt），`docs/screenshots/01-dashboard.png` + `03...08`（用虚构示例数据；真实数据截图不得进 git），`docs/RELEASE_CHECKSUMS*.txt`。
- 构建截图必须在 1480×940 或真实窗口尺寸重新拍摄；测试/QA 截图可放 ignored 的 `artifacts/`；最终清理 `.test-data*`、日志、`__pycache__`、含真实数据的 artifacts。
- 最后给用户一份中文交付说明：做完了什么、怎么用、Windows 实测/Ollama 实测结果、Mac 未签名/未真机验收、已知边界、提交 hash、安装包/DMG 的 SHA-256 与下载路径。

---

## 10. 建议实施顺序（减少返工）

1. 工程初始化 + Electron 主/preload/renderer 跑通；存储/校验/备份；虚构示例数据（8 聊天、约 500 条）与空工作区。
2. 圆角无边框窗口外壳 + 交通灯 + 托盘/单实例/最大化状态；浅/深主题 tokens；导航与页面骨架。
3. 本地分析引擎：统计、情绪、任务、报告、本地聊天摘要；工作进展/报告/首页/聊天时间线。
4. 导入导出/归档/格式解析；本机微信解析与自动同步（Windows）。
5. 设置 + DeepSeek 客户端 + 脱敏 + 测试连接；普通周期 AI 总结；聊天总结分段 map/reduce + 关于你 + 进度。
6. 纠偏 AI 对话 + correctionNotes/Turns + 优先级 prompt；记忆导图（本地 + AI + 叶子展开）；成长自我画像；回复角度。
7. 本机 Ollama（provider 设置/标签/模型列表/连接测试/原生请求/长上下文适配/think 回退）；回复/导图真实 Windows 实测。
8. 自动化测试补齐；QA 脚本与截图；修 bug 与兼容性（旧 settings、旧 workspace、标签、过期逻辑、思考字段、跨午夜示例数）。
9. 版权（lewis5499）、文档、Windows 打包、Mac Actions、Release/校验/源码 zip、清理、提交推送。

---

## 11. 交付前最终自检（逐项勾选）

- [ ] 空启动 + 示例导入；所有页面无 console error/崩溃；`npx tsc --noEmit` 通过；`npm test` 约 48 项通过。
- [ ] 冷启动后，不点击任何 AI 按钮时无任何模型请求（测试记录 0 次）；点发反馈/总结/导图/画像/回复等方式调用次数与预期一致。
- [ ] 长聊天总结不报超长错误，分段/合并/最终进度可见，覆盖所有消息；关于你/纠偏优先级/证据 ID 验证通过。
- [ ] 纠偏 AI 对话完整重写全部字段；多轮 turns 保留；后续总结仍带入；失败不污染旧数据。
- [ ] 本地导图 7 个维度层层展开；AI 导图 7 维 + 叶子展开 + 后续总结保留；`memoryMap` 校验通过。
- [ ] 成长页本地基线与 AI 画像完整（两个身份、优势、盲点、思考技术、下一句、小练习）；过期提示正确。
- [ ] 回复建议 3 条不同角度、思路/注意显示；不自动发送。
- [ ] DeepSeek 与 Ollama 都能用；Ollama 在 Windows 真机实测记录在 TEST_REPORT；旧版 Ollama 的 think 兼容有测试；Mac 不声称测过 Ollama。
- [ ] 所有版权/作者/元数据为 lewis5499；无 i2Nav/WHU/学校；安装包 VersionInfo 与 About 卡正确。
- [ ] Mac 未签名/未公证说明清楚；Windows/Mac 包 SHA-256 核对一致；源码/文档/校验值与提交一致。
- [ ] 清理：无 `.test-data*`、日志、`__pycache__`、含真实聊天/姓名的 artifacts、真实数据、profile、API Key；git 状态 clean、已 push。

现在开始：先列计划，然后实现并持续自测；遇到模糊需求作保守、可解释的默认选择并记录。做完整，不要省略上面的任何核心能力。
