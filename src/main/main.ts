import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  safeStorage,
  shell,
  Tray,
  type MenuItemConstructorOptions,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type {
  ArchiveOptions,
  AskRequest,
  ChatCorrectionChatRequest,
  ChatMemoryMapExpandRequest,
  ChatMemoryMapRequest,
  ChatSummaryRequest,
  ImportCommitRequest,
  QAEntry,
  ReplyRequest,
  SummaryRequest,
  TaskStatus,
  WechatImportRequest,
  Workspace,
  WorkspaceBackup,
} from '../shared/types';
import { resolvePeriod, startOfDay, toDateKey } from '../shared/periods';
import { reportToMarkdown } from '../shared/reportFormat';
import { AppStore } from './store';
import {
  generateLocalChatSummaryInWorkspace,
  generateLocalSummaryInWorkspace,
  scopeChatIds,
} from './reporting';
import {
  askDeepSeek,
  correctDeepSeekChatSummaryInWorkspace,
  generateDeepSeekChatSummaryInWorkspace,
  generateDeepSeekSummaryInWorkspace,
  suggestRepliesDeepSeek,
} from './intelligence';
import {
  expandDeepSeekChatMemoryMapNodeInWorkspace,
  generateDeepSeekChatMemoryMapInWorkspace,
} from './memoryMapAI';
import { chatJSON, DeepSeekConfig, fetchOllamaModels, maskSensitive, testDeepSeekConnection, testOllamaConnection } from './deepseek';
import { localAnswer, retrieveMessages } from './engine/retrieval';
import { buildArchive } from './archive';
import {
  commitParsedImport,
  parseImportFile,
  ParsedImport,
  previewFromParsed,
} from './importer';
import {
  clearWechatKeyCache,
  fetchWechatUpdates,
  listWechatChats,
  mergeWechatUpdatesIntoWorkspace,
  prepareWechatLocalImport,
} from './wechatLocal';
import { formatFullDateTime } from '../shared/periods';
import { generateDeepSeekSelfPortraitInWorkspace } from './selfPortraitAI';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'shiyu-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

const isDev = !!process.env.VITE_DEV_SERVER_URL;
let mainWindow: BrowserWindow | null = null;
let store: AppStore;
let rendererRecoveryAt = 0;
const pendingImports = new Map<string, {
  parsed: ParsedImport;
  filePath: string;
  createdAt: number;
  wechat?: { dbDir: string; accountName: string; chatUsernames: string[]; signatures: Record<string, string> };
}>();
let wechatImportRunning = false;

// Keep Electron's Chromium profile in an ASCII path. In addition to being stable across
// Windows locales, this avoids separating profiles when productName contains CJK text.
app.setName('拾语');
app.setAboutPanelOptions({
  applicationName: '拾语 ShiYu',
  applicationVersion: app.getVersion(),
  version: app.getVersion(),
  copyright: '© 2026 lewis5499. All rights reserved.',
  credits: 'Author: lewis5499\n个人独立开发，与任何机构或学校无关。',
  authors: ['lewis5499'],
});
const userDataRoot = process.env.SHIYU_USER_DATA_DIR || path.join(app.getPath('appData'), 'ShiYu');
fs.mkdirSync(userDataRoot, { recursive: true });
app.setPath('userData', userDataRoot);

function getAppPath(...parts: string[]): string {
  return path.join(app.getAppPath(), ...parts);
}

function resourcePath(...parts: string[]): string {
  if (app.isPackaged) return path.join(process.resourcesPath, ...parts);
  return path.join(app.getAppPath(), 'resources', ...parts);
}

function aiConfig(): DeepSeekConfig | null {
  const p = store.getPublicSettings();
  if (p.provider === 'ollama') {
    return {
      provider: 'ollama',
      baseUrl: p.ollamaBaseUrl,
      model: p.ollamaModel,
      apiKey: '',
      mask: p.maskBeforeSend,
      timeoutMs: 600_000,
      numCtx: 32768,
    };
  }
  const key = store.getApiKey();
  if (!key) return null;
  return {
    provider: 'deepseek',
    baseUrl: p.baseUrl,
    model: p.model,
    apiKey: key,
    mask: p.maskBeforeSend,
    timeoutMs: 120_000,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function listFilesRecursive(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

function copyImportMediaToLive(stagingDir: string, mediaDir: string): string[] {
  const copied: string[] = [];
  try {
    for (const rel of listFilesRecursive(stagingDir)) {
      const target = path.join(mediaDir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(stagingDir, rel), target);
      copied.push(target);
    }
  } catch (error) {
    for (const target of copied) { try { fs.rmSync(target, { force: true }); } catch { /* best effort */ } }
    throw error;
  }
  return copied;
}

function cleanupUnreferencedMedia(workspace: Workspace, mediaDir: string): void {
  const referenced = new Set(
    workspace.messages
      .map((m) => m.mediaRef?.replace(/\\/g, '/').replace(/^\.?\//, ''))
      .filter((value): value is string => !!value),
  );
  const files = listFilesRecursive(mediaDir);
  for (const rel of files) {
    const normalized = rel.replace(/\\/g, '/');
    if (!referenced.has(normalized)) {
      try { fs.rmSync(path.join(mediaDir, rel), { force: true }); } catch { /* best effort */ }
    }
  }
  const removeEmpty = (dir: string): boolean => {
    let empty = true;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!removeEmpty(full)) empty = false;
        if (!empty) continue;
        try { fs.rmdirSync(full); } catch { empty = false; }
      } else {
        empty = false;
      }
    }
    return empty;
  };
  try { removeEmpty(mediaDir); } catch { /* best effort */ }
}

function registerHandler(channel: string, handler: (...args: any[]) => unknown | Promise<unknown>): void {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      console.error(`[ipc:${channel}]`, error);
      throw new Error(errorMessage(error));
    }
  });
}

let workspaceTaskTail: Promise<unknown> = Promise.resolve();

/**
 * Serialize operations that may await a model response before changing workspace state.
 * Without this, two overlapping requests can create duplicate reports or overwrite the
 * context that another request just wrote. A failed task must not stop later tasks.
 */
function enqueueWorkspaceTask<T>(task: () => T | Promise<T>): Promise<T> {
  const run = workspaceTaskTail.then(task, task);
  workspaceTaskTail = run.then(() => undefined, () => undefined);
  return run;
}

function registerWorkspaceHandler(
  channel: string,
  handler: (...args: any[]) => unknown | Promise<unknown>,
): void {
  registerHandler(channel, (...args) => enqueueWorkspaceTask(() => handler(...args)));
}

function getPeriodFromRequest(req: SummaryRequest) {
  return resolvePeriod(req.periodType, {
    anchorDate: req.anchorDate || toDateKey(Date.now()),
    customStart: req.customStart,
    customEnd: req.customEnd,
  });
}

function syncContextsAfterReport(ws: Workspace, period: ReturnType<typeof resolvePeriod>, scopeKey: string, now: number): void {
  // Only current, still-running periods should advance per-chat memory automatically.
  if (period.end <= now) return;
  const { chatIds } = scopeChatIds(ws, scopeKey);
  for (const chatId of chatIds) {
    try {
      generateLocalChatSummaryInWorkspace(ws, chatId, { now });
    } catch (error) {
      console.warn('context sync skipped', chatId, errorMessage(error));
    }
  }
}

function setupProtocol(): void {
  protocol.handle('shiyu-media', async (request) => {
    try {
      const url = new URL(request.url);
      const rel = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      const full = store.resolveMediaPath(rel);
      if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
        return new Response('Not found', { status: 404 });
      }
      return net.fetch(pathToFileURL(full).toString());
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });
}

function registerIpc(): void {
  registerHandler('app:bootstrap', () => ({
    workspace: store.getWorkspace(),
    settings: store.getPublicSettings(),
    dataDir: store.dataDir,
    mediaDir: store.mediaDir,
    version: app.getVersion(),
    appName: '拾语',
    hasSafeStorage: safeStorage.isEncryptionAvailable(),
  }));

  registerHandler('workspace:get', () => store.getWorkspace());

  registerWorkspaceHandler('summary:generate', async (req: SummaryRequest) => {
    const ws = store.getWorkspace();
    const now = Date.now();
    const period = getPeriodFromRequest(req);
    const scopeKey = req.scopeKey || 'all';
    const config = aiConfig();
    let result;
    if (config) {
      result = await generateDeepSeekSummaryInWorkspace(ws, period, scopeKey, config, { force: req.force, now });
    } else {
      result = generateLocalSummaryInWorkspace(ws, period, scopeKey, { force: req.force, now });
    }
    if (store.getWorkspace() !== ws) {
      throw new Error('等待结果期间聊天数据发生了变化，这次总结没有保存，请重新生成。');
    }
    if (!result.reused) syncContextsAfterReport(ws, period, scopeKey, now);
    store.save();
    return result;
  });

  registerWorkspaceHandler('chat:summarize', async (req: ChatSummaryRequest) => {
    const ws = store.getWorkspace();
    const now = Date.now();
    const config = aiConfig();
    const result = config
      ? await generateDeepSeekChatSummaryInWorkspace(ws, req.chatId, config, {
          now,
          onProgress: (progress) => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              try { mainWindow.webContents.send('chat:summary-progress', progress); } catch { /* window may be closing */ }
            }
          },
        })
      : generateLocalChatSummaryInWorkspace(ws, req.chatId, { now });
    if (store.getWorkspace() !== ws) {
      throw new Error('等待结果期间聊天数据发生了变化，这次聊天总结没有保存，请重新生成。');
    }
    if (!result.unchanged) store.save();
    return result;
  });

  registerWorkspaceHandler('chat:correct-summary', async (req: ChatCorrectionChatRequest) => {
    const ws = store.getWorkspace();
    const config = aiConfig();
    if (!config) throw new Error('纠偏对话需要先配置 DeepSeek API Key。');
    const result = await correctDeepSeekChatSummaryInWorkspace(ws, req.chatId, req.message, config, { now: Date.now() });
    if (store.getWorkspace() !== ws) {
      throw new Error('等待纠偏期间聊天数据发生了变化，这次纠偏没有保存，请重新发送反馈。');
    }
    store.save();
    return { workspace: store.getWorkspace(), digest: result.digest, context: result.context, reply: result.reply };
  });

  registerWorkspaceHandler('chat:generate-memory-map', async (req: ChatMemoryMapRequest) => {
    const ws = store.getWorkspace();
    const config = aiConfig();
    if (!config) throw new Error('生成记忆导图需要先配置 DeepSeek API Key。');
    await generateDeepSeekChatMemoryMapInWorkspace(ws, req.chatId, config, { now: Date.now() });
    if (store.getWorkspace() !== ws) {
      throw new Error('等待导图期间聊天数据发生了变化，这次导图没有保存，请重新生成。');
    }
    store.save();
    return store.getWorkspace();
  });

  registerWorkspaceHandler('chat:expand-memory-map-node', async (req: ChatMemoryMapExpandRequest) => {
    const ws = store.getWorkspace();
    const config = aiConfig();
    if (!config) throw new Error('展开导图节点需要先配置 DeepSeek API Key。');
    await expandDeepSeekChatMemoryMapNodeInWorkspace(ws, req.chatId, req.nodeId, config, { now: Date.now() });
    if (store.getWorkspace() !== ws) {
      throw new Error('等待展开期间聊天数据发生了变化，这次展开没有保存，请重试。');
    }
    store.save();
    return store.getWorkspace();
  });

  registerWorkspaceHandler('growth:generate-portrait', async () => {
    const ws = store.getWorkspace();
    const config = aiConfig();
    if (!config) throw new Error('生成自我画像需要先配置 DeepSeek API Key，或切换为本机 Ollama。');
    await generateDeepSeekSelfPortraitInWorkspace(ws, config, { now: Date.now() });
    if (store.getWorkspace() !== ws) {
      throw new Error('等待期间聊天数据发生了变化，这次自我画像没有保存，请重新生成。');
    }
    store.save();
    return store.getWorkspace();
  });

  registerWorkspaceHandler('ask:send', async (req: AskRequest) => {
    const ws = store.getWorkspace();
    const now = Date.now();
    const scope = { start: req.start, end: req.end, chatIds: req.chatIds };
    const retrieval = retrieveMessages(ws.messages, req.question, scope, ws.chats, 14);
    const config = aiConfig();
    let entry: QAEntry;
    if (config && retrieval.sources.length > 0 && !retrieval.fallback) {
      entry = await askDeepSeek(ws, req, retrieval, config, now);
    } else {
      const ans = localAnswer(req.question, retrieval, ws.messages, req.scopeLabel, req.scopeLabel, ws.chats);
      entry = {
        id: `qa_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        question: req.question,
        answer: ans.answer,
        citedMessageIds: ans.citedMessageIds,
        scope: { start: req.start, end: req.end, chatIds: req.chatIds, label: req.scopeLabel },
        engine: 'local',
        createdAt: now,
        followUps: ans.followUps,
        retrievalCount: retrieval.matchedCount,
      };
    }
    if (store.getWorkspace() !== ws) {
      throw new Error('等待回答期间聊天数据发生了变化，这次提问没有保存，请重新提问。');
    }
    ws.questions.push(entry);
    if (ws.questions.length > 60) ws.questions = ws.questions.slice(-60);
    ws.updatedAt = now;
    store.save();
    return entry;
  });

  registerHandler('reply:suggest', async (req: ReplyRequest) => {
    return suggestRepliesDeepSeek(store.getWorkspace(), req, aiConfig(), Date.now());
  });

  registerHandler('task:update', async (req: { id: string; status: TaskStatus }) => {
    const ws = store.getWorkspace();
    const task = ws.tasks.find((t) => t.id === req.id);
    if (!task) throw new Error('找不到这条工作事项。');
    if (!['todo', 'doing', 'done', 'blocked'].includes(req.status)) throw new Error('无效的状态。');
    task.status = req.status;
    task.updatedAt = Date.now();
    ws.updatedAt = Date.now();
    store.save();
    return ws;
  });

  registerHandler('archive:create', async (opts: ArchiveOptions) => {
    const stamp = new Date();
    const stampStr = `${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}_${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}`;
    const defaultName = opts.defaultFileName || `拾语归档_${stampStr}.zip`;
    let outputPath: string;
    if (process.env.SHIYU_TEST_SAVE_DIR) {
      fs.mkdirSync(process.env.SHIYU_TEST_SAVE_DIR, { recursive: true });
      outputPath = path.join(process.env.SHIYU_TEST_SAVE_DIR, defaultName);
    } else {
      const res = await dialog.showSaveDialog(mainWindow!, {
        title: '一键导出聊天归档',
        defaultPath: path.join(app.getPath('downloads'), defaultName),
        filters: [{ name: 'ZIP 归档', extensions: ['zip'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      outputPath = res.filePath.toLowerCase().endsWith('.zip') ? res.filePath : `${res.filePath}.zip`;
    }
    const current = store.getWorkspace();
    const record = buildArchive(current, store.mediaDir, opts, outputPath);
    current.exports.unshift(record);
    if (current.exports.length > 30) current.exports = current.exports.slice(0, 30);
    store.save();
    return { canceled: false, record };
  });

  registerHandler('report:export', async (req: { reportId: string }) => {
    const ws = store.getWorkspace();
    const report = ws.reports.find((r) => r.id === req.reportId);
    if (!report) throw new Error('找不到这份报告。');
    const title = report.title.replace(/[\\/:*?"<>|]/g, '_');
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '导出报告为 Markdown',
      defaultPath: path.join(app.getPath('downloads'), `拾语_${title}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const outputPath = res.filePath.toLowerCase().endsWith('.md') ? res.filePath : `${res.filePath}.md`;
    fs.writeFileSync(outputPath, reportToMarkdown(report), 'utf8');
    return { canceled: false, path: outputPath };
  });

  registerHandler('report:exportText', async (req: { reportId: string; markdown: string }) => {
    const report = store.getWorkspace().reports.find((r) => r.id === req.reportId);
    if (!report) throw new Error('找不到这份报告。');
    const title = report.title.replace(/[\\/:*?"<>|]/g, '_');
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '导出报告',
      defaultPath: path.join(app.getPath('downloads'), `拾语_${title}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(res.filePath, req.markdown, 'utf8');
    return { canceled: false, path: res.filePath };
  });

  registerHandler('path:reveal', async (p: string) => {
    if (!p) return;
    if (fs.existsSync(p)) shell.showItemInFolder(p);
    else if (fs.existsSync(path.dirname(p))) shell.openPath(path.dirname(p));
  });

  registerHandler('shell:openExternal', async (url: string) => {
    if (!/^https?:\/\//i.test(url)) throw new Error('只允许打开 http/https 链接。');
    await shell.openExternal(url);
  });

  registerHandler('media:open', async (mediaRef: string) => {
    const full = store.resolveMediaPath(mediaRef);
    if (!full || !fs.existsSync(full)) throw new Error('本机没有找到这个附件文件。');
    const err = await shell.openPath(full);
    if (err) throw new Error(`无法打开附件：${err}`);
  });

  registerHandler('import:pick', async (source?: 'file' | 'wechat', options?: WechatImportRequest) => {
    if (source === 'wechat') {
      if (wechatImportRunning) throw new Error('正在读取本机微信数据库，请稍等片刻。');
      wechatImportRunning = true;
      try {
        const days = Math.max(1, Math.min(3650, Number(process.env.SHIYU_WECHAT_DAYS) || 30));
        let startMs: number | undefined;
        let endMs: number | undefined;
        let chatUsernames: string[] | undefined;
        if (options && typeof options === 'object') {
          if (options.startMs !== undefined) {
            if (!Number.isFinite(options.startMs) || options.startMs < 0) throw new Error('开始时间不正确，请重新选择。');
            startMs = options.startMs;
          }
          if (options.endMs !== undefined) {
            if (!Number.isFinite(options.endMs) || options.endMs < 0) throw new Error('结束时间不正确，请重新选择。');
            endMs = options.endMs;
          }
          if (startMs !== undefined && endMs !== undefined && startMs > endMs) throw new Error('开始时间不能晚于结束时间。');
          if (options.chatUsernames !== undefined) {
            if (!Array.isArray(options.chatUsernames) || options.chatUsernames.some((name) => typeof name !== 'string')) throw new Error('聊天选择不正确，请重新选择。');
            if (options.chatUsernames.length === 0) throw new Error('请至少选择一个聊天。');
            chatUsernames = [...new Set(options.chatUsernames)];
          }
        }
        const prepared = await prepareWechatLocalImport(store.getWorkspace(), { days, startMs, endMs, chatUsernames });
        const token = randomUUID();
        pendingImports.set(token, {
          parsed: prepared.parsed,
          filePath: '',
          createdAt: Date.now(),
          wechat: {
            dbDir: prepared.dbDir,
            accountName: prepared.accountName,
            chatUsernames: prepared.parsed.chats.map((chat) => chat.sourceUsername).filter((name): name is string => !!name),
            signatures: prepared.signatures,
          },
        });
        for (const [key, value] of pendingImports) if (Date.now() - value.createdAt > 30 * 60_000) pendingImports.delete(key);
        const preview = previewFromParsed(prepared.parsed, store.getWorkspace(), token);
        preview.sourceKind = 'wechat-local';
        return { canceled: false, preview };
      } finally {
        wechatImportRunning = false;
      }
    }
    let filePath: string | undefined;
    if (process.env.SHIYU_TEST_IMPORT_FILE) {
      filePath = process.env.SHIYU_TEST_IMPORT_FILE;
    } else {
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: '选择聊天记录文件',
        properties: ['openFile'],
        filters: [
          { name: '聊天记录（拾语归档 / JSON / TXT / CSV / HTML）', extensions: ['zip', 'json', 'jsonl', 'ndjson', 'txt', 'csv', 'html', 'htm'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
      if (res.canceled || !res.filePaths[0]) return { canceled: true };
      filePath = res.filePaths[0];
    }
    if (!filePath) return { canceled: true };
    const { parsed } = parseImportFile(filePath, store.getWorkspace());
    const token = randomUUID();
    pendingImports.set(token, { parsed, filePath, createdAt: Date.now() });
    // Drop previews older than 30 minutes.
    for (const [key, value] of pendingImports) if (Date.now() - value.createdAt > 30 * 60_000) pendingImports.delete(key);
    return { canceled: false, preview: previewFromParsed(parsed, store.getWorkspace(), token) };
  });

  registerWorkspaceHandler('import:commit', async (req: ImportCommitRequest) => {
    const pending = pendingImports.get(req.token);
    if (!pending) throw new Error('导入预览已过期，请重新选择文件。');
    if (Date.now() - pending.createdAt > 30 * 60_000) {
      pendingImports.delete(req.token);
      throw new Error('导入预览已经超过 30 分钟，请重新选择文件。');
    }
    if (!req.selfSenderId) throw new Error('请选择“哪一位是你”，以便正确区分本人发言。');
    const senderExists = pending.parsed.chats.some((chat) => chat.messages.some((m) => m.senderId === req.selfSenderId));
    const knownWechatSelf = pending.parsed.sourceKind === 'wechat-local' && pending.parsed.suggestedSelfId === req.selfSenderId;
    if (!senderExists && !knownWechatSelf) throw new Error('你在预览中选择的本人身份不在这个文件里，请重新选择文件。');
    const now = Date.now();
    const response = (result: ReturnType<typeof commitParsedImport>) => ({
      importedMessages: result.importedMessages,
      skippedDuplicates: result.skippedDuplicates,
      chatId: result.chatId,
      chatName: result.chatName,
      workspace: store.getWorkspace(),
    });

    // Build and verify the new workspace in memory, then copy new media into the live
    // media folder. Existing media is never moved or deleted before workspace.json has
    // been atomically replaced, so a crash at any point leaves the old workspace usable.
    const stagingMediaDir = `${store.mediaDir}.importing-${randomUUID()}`;
    let copiedTargets: string[] = [];
    let result: ReturnType<typeof commitParsedImport> | undefined;
    try {
      const draft = structuredClone(store.getWorkspace());
      const previousSync = draft.wechatSync;
      result = commitParsedImport(draft, stagingMediaDir, pending.parsed, {
        selfSenderId: req.selfSenderId,
        replaceDemo: req.replaceDemo,
        now,
      });
      if (pending.wechat) {
        const selected = pending.wechat.chatUsernames;
        const reuse = !req.replaceDemo && previousSync?.enabled && previousSync.dbDir === pending.wechat.dbDir;
        result.workspace.wechatSync = {
          enabled: true,
          dbDir: pending.wechat.dbDir,
          accountName: pending.wechat.accountName,
          chatUsernames: [...new Set([...(reuse ? previousSync!.chatUsernames : []), ...selected])],
          cursorMs: reuse ? previousSync!.cursorMs : now - 120_000,
          lastSyncAt: now,
          signatures: pending.wechat.signatures,
        };
      } else if (req.replaceDemo) {
        delete result.workspace.wechatSync;
      }
      copiedTargets = copyImportMediaToLive(stagingMediaDir, store.mediaDir);
      store.replaceWorkspace(result.workspace);
      if (req.replaceDemo) {
        try { cleanupUnreferencedMedia(store.getWorkspace(), store.mediaDir); } catch { /* old files can be cleaned later */ }
      }
      restartWechatAutoSync();
    } catch (error) {
      for (const target of copiedTargets) { try { fs.rmSync(target, { force: true }); } catch { /* best effort */ } }
      throw error;
    } finally {
      try { fs.rmSync(stagingMediaDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
    pendingImports.delete(req.token);
    return response(result!);
  });

  registerHandler('import:cancel', async (req: { token: string }) => {
    pendingImports.delete(req.token);
  });

  registerHandler('settings:save', async (req: {
    provider?: 'deepseek' | 'ollama';
    baseUrl: string;
    model: string;
    ollamaBaseUrl?: string;
    ollamaModel?: string;
    maskBeforeSend: boolean;
    apiKey?: string;
    clearKey?: boolean;
  }) => {
    const provider = req.provider === 'ollama' ? 'ollama' : 'deepseek';
    if (provider === 'ollama') {
      if (!/^https?:\/\//i.test((req.ollamaBaseUrl || '').trim())) throw new Error('Ollama 地址需要以 http:// 或 https:// 开头。');
      if (!(req.ollamaModel || '').trim()) throw new Error('请填写 Ollama 模型名，例如 qwen3:8b。');
    } else {
      if (!/^https?:\/\//i.test(req.baseUrl.trim())) throw new Error('Base URL 需要以 https:// 或 http:// 开头。');
      if (!req.model.trim()) throw new Error('请填写模型名称。');
    }
    const settings = store.updateSettings({ ...req, provider });
    return { settings, ok: true, message: '设置已保存到本机。' };
  });

  registerHandler('settings:test', async () => {
    const p = store.getPublicSettings();
    if (p.provider === 'ollama') {
      return testOllamaConnection({ baseUrl: p.ollamaBaseUrl, model: p.ollamaModel });
    }
    const key = store.getApiKey();
    if (!key) return { ok: false, message: '尚未保存 API Key。请先粘贴 DeepSeek API Key 并保存。' };
    return testDeepSeekConnection({ baseUrl: p.baseUrl, model: p.model, apiKey: key });
  });

  registerHandler('ollama:list-models', async (req?: { baseUrl?: string }) => {
    const p = store.getPublicSettings();
    const url = (req?.baseUrl || p.ollamaBaseUrl || 'http://127.0.0.1:11434').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('Ollama 地址需要以 http:// 或 https:// 开头。');
    return fetchOllamaModels(url);
  });

  registerHandler('workspace:reset-demo', () => {
    const ws = store.resetDemo();
    store.save();
    restartWechatAutoSync();
    return ws;
  });

  registerHandler('workspace:clear', () => {
    const ws = store.clearAll();
    restartWechatAutoSync();
    return ws;
  });

  registerHandler('wechat:list-chats', async () => {
    if (wechatImportRunning) throw new Error('正在读取微信数据库，请稍等片刻。');
    return listWechatChats();
  });

  registerWorkspaceHandler('wechat:set-sync', async (enabled: boolean) => {
    const ws = store.getWorkspace();
    if (!ws.wechatSync) throw new Error('还没有导入过本机微信记录，无法开启自动同步。');
    ws.wechatSync.enabled = !!enabled;
    if (enabled) ws.wechatSync.lastError = undefined;
    store.save();
    restartWechatAutoSync();
    return ws;
  });

  registerHandler('workspace:backup', async () => {
    const d = new Date();
    const name = `拾语工作区备份_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '导出工作区备份',
      defaultPath: path.join(app.getPath('downloads'), name),
      filters: [{ name: '拾语工作区备份', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const backup: WorkspaceBackup = {
      kind: 'shiyu-workspace-backup',
      version: 1,
      exportedAt: Date.now(),
      workspace: store.getWorkspace(),
    };
    fs.writeFileSync(res.filePath, JSON.stringify(backup), 'utf8');
    return { canceled: false, path: res.filePath };
  });

  registerHandler('workspace:restore-backup', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择拾语工作区备份',
      properties: ['openFile'],
      filters: [{ name: '拾语工作区备份', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths[0]) return { canceled: true };
    let backup: WorkspaceBackup;
    try {
      backup = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')) as WorkspaceBackup;
    } catch {
      throw new Error('无法读取这个备份文件，JSON 格式可能有误。');
    }
    if (backup.kind !== 'shiyu-workspace-backup' || !backup.workspace || !Array.isArray(backup.workspace.messages)) {
      throw new Error('这不是拾语工作区备份文件。若要导入聊天记录，请到「导出与导入」选择导入。');
    }
    try {
      const ws = store.replaceWorkspace(backup.workspace);
      restartWechatAutoSync();
      return { canceled: false, workspace: ws };
    } catch {
      throw new Error('这个备份文件里的聊天数据不完整，无法恢复。当前数据没有改变，请换一个备份文件。');
    }
  });

  registerHandler('workspace:open-dir', async () => {
    await shell.openPath(store.dataDir);
  });

  registerHandler('window:set-theme', (theme: string) => {
    // Custom traffic-light controls and the rounded shell follow CSS theme tokens.
    void theme;
  });

  registerHandler('window:minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
  });

  registerHandler('window:toggle-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });

  registerHandler('window:close', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });

  registerHandler('window:state', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { maximized: false, fullscreen: false, minimized: false, visible: false, tray: !!tray };
    return {
      maximized: mainWindow.isMaximized(),
      fullscreen: mainWindow.isFullScreen(),
      minimized: mainWindow.isMinimized(),
      visible: mainWindow.isVisible(),
      tray: !!tray,
    };
  });
}

/* ---------- WeChat incremental auto-sync ---------- */

const WECHAT_SYNC_INTERVAL_MS = 5000;
const WECHAT_SYNC_ERROR_DELAY_MS = 15000;
let wechatSyncTimer: NodeJS.Timeout | null = null;
let wechatSyncRunning = false;
let wechatSyncEpoch = 0;

function notifyWorkspaceChanged(added: number): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send('workspace:changed', {
      workspace: store.getWorkspace(),
      source: 'wechat-sync',
      added,
      at: Date.now(),
    });
  } catch { /* window may be navigating */ }
}

function stopWechatAutoSync(): void {
  wechatSyncEpoch += 1;
  if (wechatSyncTimer) {
    clearTimeout(wechatSyncTimer);
    wechatSyncTimer = null;
  }
}

function scheduleWechatAutoSync(delay: number, epoch: number): void {
  if (epoch !== wechatSyncEpoch) return;
  if (wechatSyncTimer) clearTimeout(wechatSyncTimer);
  wechatSyncTimer = setTimeout(() => {
    wechatSyncTimer = null;
    void runWechatAutoSyncTick(epoch);
  }, delay);
}

/** Start (or restart) polling based on the current workspace sync configuration. */
function restartWechatAutoSync(): void {
  stopWechatAutoSync();
  const ws = store.getWorkspace();
  const sync = ws.wechatSync;
  if (!sync?.enabled || sync.chatUsernames.length === 0) return;
  if (!ws.chats.some((chat) => chat.sourceUsername)) return;
  const epoch = wechatSyncEpoch;
  scheduleWechatAutoSync(3500, epoch);
}

async function runWechatAutoSyncTick(epoch: number): Promise<void> {
  if (epoch !== wechatSyncEpoch) return;
  if (wechatSyncRunning) {
    scheduleWechatAutoSync(2000, epoch);
    return;
  }
  const initial = store.getWorkspace().wechatSync;
  if (!initial?.enabled || initial.chatUsernames.length === 0) return;
  wechatSyncRunning = true;
  let delay = WECHAT_SYNC_INTERVAL_MS;
  try {
    await enqueueWorkspaceTask(async () => {
      if (epoch !== wechatSyncEpoch) return;
      const ws = store.getWorkspace();
      const sync = ws.wechatSync;
      if (!sync?.enabled) return;
      let result;
      try {
        result = await fetchWechatUpdates({
          dbDir: sync.dbDir,
          accountName: sync.accountName,
          chatUsernames: sync.chatUsernames,
          cursorMs: sync.cursorMs,
          signatures: sync.signatures,
        });
      } catch (error) {
        // Keys are cached in memory; a failed read (WeChat restart/moved data)
        // should force a fresh extraction on the next attempt.
        clearWechatKeyCache();
        throw error;
      }
      if (epoch !== wechatSyncEpoch) return;
      const latest = store.getWorkspace();
      const live = latest.wechatSync;
      if (!live || !live.enabled || live.dbDir !== sync.dbDir) return;
      live.signatures = result.signatures;
      live.cursorMs = Math.max(live.cursorMs, result.cursorMs);
      const parsed = result.parsed;
      let added = 0;
      if (parsed && result.messageCount > 0) {
        added = mergeWechatUpdatesIntoWorkspace(latest, parsed.chats).added;
      }
      if (parsed) {
        // Parsing succeeded; clear an old failure and persist the new snapshot.
        if (added > 0) {
          live.lastSyncAt = Date.now();
          live.lastError = undefined;
          store.save();
          notifyWorkspaceChanged(added);
        } else if (live.lastError) {
          live.lastError = undefined;
          store.save();
          notifyWorkspaceChanged(0);
        } else if (result.signatures !== sync.signatures || result.parsed) {
          // Keep the new cursor/signatures in memory; the next real message
          // will persist them together with its data.
          live.cursorMs = Math.max(live.cursorMs, result.cursorMs);
        }
      }
    });
  } catch (error) {
    delay = WECHAT_SYNC_ERROR_DELAY_MS;
    await enqueueWorkspaceTask(async () => {
      const ws = store.getWorkspace();
      const sync = ws.wechatSync;
      if (!sync?.enabled || epoch !== wechatSyncEpoch) return;
      const message = errorMessage(error).slice(0, 240);
      if (sync.lastError !== message) {
        sync.lastError = message;
        store.save();
        notifyWorkspaceChanged(0);
      }
    }).catch(() => { /* best effort */ });
  } finally {
    wechatSyncRunning = false;
    if (epoch === wechatSyncEpoch) scheduleWechatAutoSync(delay, epoch);
  }
}

/* ---------- System tray ---------- */

let tray: Tray | null = null;
let isQuitting = false;

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (process.platform === 'darwin') {
    try { app.dock?.show(); } catch { /* ignore */ }
  } else {
    mainWindow.setSkipTaskbar(false);
  }
  mainWindow.show();
  mainWindow.focus();
}

function hideMainWindowToTray(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!tray) return;
  if (process.platform === 'darwin') {
    try { app.dock?.hide(); } catch { /* ignore */ }
  } else {
    mainWindow.setSkipTaskbar(true);
  }
  mainWindow.hide();
}

function createTray(): void {
  if (tray) return;
  try {
    const iconPath = app.isPackaged ? resourcePath('icon.png') : getAppPath('build', 'icon.png');
    let icon = nativeImage.createFromPath(iconPath);
    if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 });
    tray = new Tray(icon);
    tray.setToolTip('拾语 · 聊天工作台');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '显示拾语', click: () => showMainWindow() },
      { label: '隐藏到托盘', click: () => hideMainWindowToTray() },
      { type: 'separator' },
      { label: '退出拾语', click: () => { isQuitting = true; app.quit(); } },
    ]));
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
  } catch (error) {
    console.error('tray creation failed', error);
    tray = null;
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    roundedCorners: true,
    title: '拾语 · 聊天工作台',
    icon: app.isPackaged ? resourcePath('icon.png') : getAppPath('build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged || process.env.SHIYU_DEVTOOLS === '1',
      spellcheck: false,
    },
  });
  mainWindow = win;
  win.once('ready-to-show', () => {
    win.show();
  });
  win.on('minimize', () => {
    // Electron's minimize event cannot be cancelled; once it fires, hide the
    // window and remove its taskbar button so it lives in the tray instead.
    // The window (and WeChat auto-sync) stays alive; reopen from tray or by
    // launching 拾语 a second time.
    hideMainWindowToTray();
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('http://127.0.0.1') || url.startsWith('file:')) return;
    event.preventDefault();
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    console.error('renderer process gone', details.reason);
    if (Date.now() - rendererRecoveryAt > 30_000) {
      rendererRecoveryAt = Date.now();
      // A crashed webContents cannot always be revived with reload(). Recreate the window
      // first, then dispose the old one; workspace data is already safe in the main process.
      setTimeout(() => {
        if (win.isDestroyed()) return;
        createWindow();
        setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 300);
      }, 600);
    }
  });
  win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame) return;
    console.error('window failed to load', code, description, url);
    if (Date.now() - rendererRecoveryAt > 30_000) {
      rendererRecoveryAt = Date.now();
      setTimeout(() => { if (!win.isDestroyed() && !win.webContents.isLoading()) win.webContents.reload(); }, 1000);
    }
  });
  if (isDev) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL!);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'renderer', 'index.html'));
  }
}

function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: '拾语',
      submenu: [
        { role: 'about', label: '关于拾语' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏拾语' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出拾语' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
        { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize', label: '最小化' }, { role: 'zoom', label: '缩放' }, { role: 'front', label: '前置全部窗口' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.shiyu.chatassistant');
  setupApplicationMenu();
  const dataDir = process.env.SHIYU_DATA_DIR || path.join(app.getPath('userData'), 'workspace');
  const demoSource = process.env.SHIYU_DEMO_MEDIA_DIR || resourcePath('demo-media');
  store = new AppStore({
    dataDir,
    demoMediaSourceDir: demoSource,
    encrypt: (plain) => {
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.encryptString(plain).toString('base64');
      }
      return Buffer.from(plain, 'utf8').toString('base64');
    },
    decrypt: (enc) => {
      const buf = Buffer.from(enc, 'base64');
      if (safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(buf);
      return buf.toString('utf8');
    },
  });
  store.init();
  setupProtocol();
  registerIpc();
  createWindow();
  createTray();
  restartWechatAutoSync();

  app.on('activate', () => {
    showMainWindow();
  });
}).catch((error) => {
  console.error('startup failed', error);
  dialog.showErrorBox(
    '拾语无法打开数据',
    `启动时遇到问题：${errorMessage(error)}\n\n请确认数据文件夹可以写入，或稍后重新打开拾语。`,
  );
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  stopWechatAutoSync();
  if (tray) {
    try { tray.destroy(); } catch { /* ignore */ }
    tray = null;
  }
});

void chatJSON;
void maskSensitive;
void os;
void startOfDay;
void formatFullDateTime;
