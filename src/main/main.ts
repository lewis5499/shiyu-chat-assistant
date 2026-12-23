import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type {
  ArchiveOptions,
  AskRequest,
  ChatSummaryRequest,
  ImportCommitRequest,
  QAEntry,
  ReplyRequest,
  SummaryRequest,
  TaskStatus,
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
  generateDeepSeekChatSummaryInWorkspace,
  generateDeepSeekSummaryInWorkspace,
  suggestRepliesDeepSeek,
} from './intelligence';
import { chatJSON, DeepSeekConfig, maskSensitive, testDeepSeekConnection } from './deepseek';
import { localAnswer, retrieveMessages } from './engine/retrieval';
import { buildArchive } from './archive';
import {
  commitParsedImport,
  parseImportFile,
  ParsedImport,
  previewFromParsed,
} from './importer';
import { prepareWechatLocalImport } from './wechatLocal';
import { formatFullDateTime } from '../shared/periods';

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
const pendingImports = new Map<string, { parsed: ParsedImport; filePath: string; createdAt: number }>();
let wechatImportRunning = false;

// Keep Electron's Chromium profile in an ASCII path. In addition to being stable across
// Windows locales, this avoids separating profiles when productName contains CJK text.
app.setName('拾语');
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
  const key = store.getApiKey();
  if (!key) return null;
  const p = store.getPublicSettings();
  return {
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
      ? await generateDeepSeekChatSummaryInWorkspace(ws, req.chatId, config, { now })
      : generateLocalChatSummaryInWorkspace(ws, req.chatId, { now });
    if (store.getWorkspace() !== ws) {
      throw new Error('等待结果期间聊天数据发生了变化，这次聊天总结没有保存，请重新生成。');
    }
    if (!result.unchanged) store.save();
    return result;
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

  registerHandler('import:pick', async (source?: 'file' | 'wechat') => {
    if (source === 'wechat') {
      if (wechatImportRunning) throw new Error('正在读取本机微信数据库，请稍等片刻。');
      wechatImportRunning = true;
      try {
        const days = Math.max(1, Math.min(3650, Number(process.env.SHIYU_WECHAT_DAYS) || 30));
        const prepared = await prepareWechatLocalImport(store.getWorkspace(), { days });
        const token = randomUUID();
        pendingImports.set(token, { parsed: prepared.parsed, filePath: '', createdAt: Date.now() });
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
    if (!senderExists) throw new Error('你在预览中选择的本人身份不在这个文件里，请重新选择文件。');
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
      result = commitParsedImport(draft, stagingMediaDir, pending.parsed, {
        selfSenderId: req.selfSenderId,
        replaceDemo: req.replaceDemo,
        now,
      });
      copiedTargets = copyImportMediaToLive(stagingMediaDir, store.mediaDir);
      store.replaceWorkspace(result.workspace);
      if (req.replaceDemo) {
        try { cleanupUnreferencedMedia(store.getWorkspace(), store.mediaDir); } catch { /* old files can be cleaned later */ }
      }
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
    baseUrl: string;
    model: string;
    maskBeforeSend: boolean;
    apiKey?: string;
    clearKey?: boolean;
  }) => {
    if (!/^https?:\/\//i.test(req.baseUrl.trim())) throw new Error('Base URL 需要以 https:// 或 http:// 开头。');
    if (!req.model.trim()) throw new Error('请填写模型名称。');
    const settings = store.updateSettings(req);
    return { settings, ok: true, message: '设置已保存到本机。' };
  });

  registerHandler('settings:test', async () => {
    const key = store.getApiKey();
    const p = store.getPublicSettings();
    if (!key) return { ok: false, message: '尚未保存 API Key。请先粘贴 DeepSeek API Key 并保存。' };
    return testDeepSeekConnection({ baseUrl: p.baseUrl, model: p.model, apiKey: key });
  });

  registerHandler('workspace:reset-demo', () => {
    const ws = store.resetDemo();
    store.save();
    return ws;
  });

  registerHandler('workspace:clear', () => {
    const ws = store.clearAll();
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
      return { canceled: false, workspace: ws };
    } catch {
      throw new Error('这个备份文件里的聊天数据不完整，无法恢复。当前数据没有改变，请换一个备份文件。');
    }
  });

  registerHandler('workspace:open-dir', async () => {
    await shell.openPath(store.dataDir);
  });

  registerHandler('window:set-theme', (theme: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const dark = theme === 'dark';
    mainWindow.setTitleBarOverlay({
      color: dark ? '#0e1521' : '#EEF2F7',
      symbolColor: dark ? '#dbe5f1' : '#344760',
      height: 46,
    });
    mainWindow.setBackgroundColor(dark ? '#0c121c' : '#F2F5F9');
  });
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    backgroundColor: '#F2F5F9',
    title: '拾语 · 聊天工作台',
    icon: app.isPackaged ? resourcePath('icon.png') : getAppPath('build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#EEF2F7',
      symbolColor: '#344760',
      height: 46,
    },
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

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.shiyu.chatassistant');
  Menu.setApplicationMenu(null);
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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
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

void chatJSON;
void maskSensitive;
void os;
void startOfDay;
void formatFullDateTime;
