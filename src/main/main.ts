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
  screen,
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
  Message,
  QAEntry,
  ReplyRequest,
  SummaryRequest,
  TaskInput,
  TaskStatus,
  WechatImportRequest,
  Workspace,
  WorkspaceBackup,
} from '../shared/types';
import { resolvePeriod, startOfDay, toDateKey } from '../shared/periods';
import { reportToMarkdown } from '../shared/reportFormat';
import { saveTask } from '../shared/tasks';
import {
  isBatchAspect,
  planBatchSummaryTasks,
  type BatchSummaryJobSnapshot,
  type BatchSummaryRequest,
  type BatchSummaryTask,
} from '../shared/batchSummary';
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
  ParsedImport,
  previewFromParsed,
} from './importer';
import { Worker } from 'node:worker_threads';
import { chatKey, fileSignature, filterExport, verifySelection, type ExportSelection } from './exportFiles';
import {
  clearWechatKeyCache,
  fetchWechatUpdates,
  listWechatChats,
  mergeWechatUpdatesIntoWorkspace,
  prepareWechatLocalImport,
} from './wechatLocal';
import { formatFullDateTime } from '../shared/periods';
import { changePortrait } from './personPortrait';
import { generateDeepPersonPortraitInWorkspace } from './personDeepProfile';
import { generatePersonPersonalityInWorkspace } from './personPersonality';
import type { PortraitAction } from '../shared/people';
import { generateDeepSeekSelfPortraitInWorkspace } from './selfPortraitAI';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'shiyu-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

const isDev = !app.isPackaged && !!process.env.VITE_DEV_SERVER_URL;
let mainWindow: BrowserWindow | null = null;
let store: AppStore;
let rendererRecoveryAt = 0;
// Electron's transparent frameless Windows window resizes to the work area on maximize
// but does not set the native maximized flag (and cannot undo it). Track that state here.
let roundedMaximized = false;
let roundedRestoreBounds: { x: number; y: number; width: number; height: number } | null = null;
interface ActiveBatchSummary {
  snapshot: BatchSummaryJobSnapshot;
  tasks: BatchSummaryTask[];
  config: DeepSeekConfig;
  cancelRequested: boolean;
}
let activeBatchSummary: ActiveBatchSummary | null = null;
type LocalWechatPending = {
  dbDir: string;
  accountName: string;
  chatUsernames: string[];
  signatures: Record<string, string>;
};
type PreviewSession = {
  parsed: ParsedImport;
  /** Only file/batch imports have a file selection to re-verify before commit. */
  selection?: ExportSelection;
  createdAt: number;
  wechat?: LocalWechatPending;
};
const pendingImports = new Map<string, PreviewSession>();
let batchSession: (PreviewSession & { selection: ExportSelection; id: string }) | undefined;
let watcher: { selection: ExportSelection; selfSenderId: string } | undefined;
let sessionEpoch = 0;
let wechatImportRunning = false;

function isLocalWechatSync(sync: Workspace['wechatSync'] | undefined): boolean {
  return !!sync && sync.source !== 'export-file' && sync.dbDir !== 'session';
}

function expirePreview(token: string) {
  setTimeout(() => {
    pendingImports.delete(token);
    if (batchSession?.id === token) batchSession = undefined;
  }, 30 * 60_000).unref();
}

async function chooseExports(batch: boolean): Promise<ExportSelection | undefined> {
  const extensions = ['json', 'jsonl', 'ndjson', 'csv', 'tsv', 'txt', 'log', 'md', 'html', 'htm'];
  if (!batch) extensions.push('zip');
  const testFile = process.env.SHIYU_TEST_IMPORT_FILE;
  const result = testFile && process.env.SHIYU_DATA_DIR
    ? { canceled: false, filePaths: batch ? testFile.split(path.delimiter) : [testFile] }
    : await dialog.showOpenDialog(mainWindow!, {
      title: batch ? '选择一个或多个聊天导出文件' : '选择聊天记录或拾语归档',
      properties: batch ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: '聊天记录', extensions }],
    });
  if (result.canceled || !result.filePaths.length) return;
  const files = [...new Set(result.filePaths)];
  return { files, signature: fileSignature(files) };
}

function readExports(selection: ExportSelection, batch: boolean): Promise<ParsedImport> {
  return new Promise((resolve, reject) => {
    const workerPath = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'importWorker.cjs')
      : path.join(__dirname, 'importWorker.cjs');
    const worker = new Worker(workerPath, {
      workerData: { selection, batch, selfName: store.getWorkspace().selfName },
    });
    worker.once('message', ({ parsed, error }) => error ? reject(new Error(error)) : resolve(parsed));
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('解析进程提前结束，建议拆分文件后重试。')));
  });
}

function forgetSelections() {
  watcher = undefined;
  batchSession = undefined;
  pendingImports.clear();
  sessionEpoch++;
}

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
      fs.copyFileSync(path.join(stagingDir, rel), target, fs.constants.COPYFILE_EXCL);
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
    if (_event.sender !== mainWindow?.webContents || _event.senderFrame !== _event.sender.mainFrame) throw new Error('仅允许主窗口操作。');
    try {
      return await handler(...args);
    } catch (error) {
      console.error(`[ipc:${channel}] 操作失败`);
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

function publishBatchSummary(job = activeBatchSummary): void {
  if (!job || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  try { mainWindow.webContents.send('batch:summary-progress', job.snapshot); } catch { /* window may be closing */ }
}

function normalizeBatchSummaryRequest(raw: BatchSummaryRequest): BatchSummaryRequest {
  if (!raw || !Array.isArray(raw.chatIds) || !Array.isArray(raw.aspects)) throw new Error('批量总结请求格式不正确。');
  const chatIds = [...new Set(raw.chatIds.filter((id) => typeof id === 'string'))];
  const aspects = [...new Set(raw.aspects.filter(isBatchAspect))];
  if (aspects.length === 0) throw new Error('请至少选择一种要生成的 AI 内容。');
  if (aspects.some((aspect) => aspect !== 'selfPortrait') && chatIds.length === 0) throw new Error('请至少选择一个聊天。');
  return { chatIds, aspects, refreshExisting: raw.refreshExisting === true };
}

async function executeBatchSummaryTask(job: ActiveBatchSummary, task: BatchSummaryTask, config: DeepSeekConfig): Promise<string> {
  const ws = structuredClone(store.getWorkspace());
  const now = Date.now();
  switch (task.aspect) {
    case 'chatSummary': {
      if (!task.chatId) throw new Error('缺少会话编号。');
      const result = await generateDeepSeekChatSummaryInWorkspace(ws, task.chatId, config, {
        now,
        onProgress: (progress) => {
          if (job.snapshot.current?.task.id !== task.id) return;
          job.snapshot.current.progress = progress.stage === 'chunk'
            ? (progress.current > 0 ? `分段阅读 ${progress.current}/${progress.total}` : '正在分段阅读…')
            : progress.stage === 'merge' ? `合并摘要 ${progress.current}/${progress.total}` : '整理最终摘要…';
          publishBatchSummary(job);
        },
      });
      if (result.unchanged) return '已是最新，无需重做';
      store.replaceWorkspace(ws);
      return `已更新${result.digest ? `，本次处理 ${result.digest.messageCount} 条` : ''}${result.addedTasks ? `，新增 ${result.addedTasks} 项待办` : ''}`;
    }
    case 'memoryMap': {
      if (!task.chatId) throw new Error('缺少会话编号。');
      await generateDeepSeekChatMemoryMapInWorkspace(ws, task.chatId, config, { now });
      store.replaceWorkspace(ws);
      return '记忆导图已生成';
    }
    case 'myPortrait':
    case 'otherPortrait': {
      if (!task.chatId || task.memberId === undefined) throw new Error('缺少画像成员。');
      const chatPortraits = await changePortrait(ws, { chatId: task.chatId, memberId: task.memberId, action: 'generate' }, config);
      ws.chatPortraits = chatPortraits;
      store.replaceWorkspace(ws);
      return task.memberId === null ? '我的画像已更新' : '对方画像已更新';
    }
    case 'selfPortrait': {
      await generateDeepSeekSelfPortraitInWorkspace(ws, config, { now });
      store.replaceWorkspace(ws);
      return '全局自我画像已更新';
    }
    default:
      throw new Error('不支持的批量总结类型。');
  }
}

async function runBatchSummaryJob(job: ActiveBatchSummary): Promise<void> {
  const snap = job.snapshot;
  let consecutiveFailures = 0;
  for (let index = 0; index < job.tasks.length; index += 1) {
    if (job.cancelRequested) break;
    const task = job.tasks[index];
    snap.current = { index, task, progress: '准备处理…' };
    publishBatchSummary(job);
    try {
      const step = await enqueueWorkspaceTask(async (): Promise<{ stopped: boolean; message?: string }> => {
        if (job.cancelRequested) return { stopped: true };
        return { stopped: false, message: await executeBatchSummaryTask(job, task, job.config) };
      });
      if (step.stopped) break;
      consecutiveFailures = 0;
      snap.succeeded += 1;
      snap.results.push({ taskId: task.id, aspect: task.aspect, title: task.title, chatId: task.chatId, status: 'success', message: step.message || '完成', at: Date.now() });
    } catch (error) {
      consecutiveFailures += 1;
      snap.failed += 1;
      const message = errorMessage(error).slice(0, 500) || '未知错误';
      snap.lastError = message;
      snap.results.push({ taskId: task.id, aspect: task.aspect, title: task.title, chatId: task.chatId, status: 'failed', message, at: Date.now() });
    }
    snap.completed = index + 1;
    publishBatchSummary(job);
    if (consecutiveFailures >= 3) {
      snap.stopReason = '连续 3 项失败，已自动停止；已完成的结果已保留。';
      break;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  snap.completed = Math.max(snap.completed, 0);
  snap.current = null;
  snap.cancelling = false;
  snap.finishedAt = Date.now();
  if (job.cancelRequested) snap.status = 'cancelled';
  else if (snap.stopReason) snap.status = 'failed';
  else snap.status = 'done';
  publishBatchSummary(job);
}

async function startBatchSummaryJob(raw: BatchSummaryRequest): Promise<BatchSummaryJobSnapshot> {
  if (activeBatchSummary?.snapshot.status === 'running') throw new Error('已有批量总结在运行，请先等待它完成或停止。');
  const config = aiConfig();
  if (!config) throw new Error('批量 AI 总结需要先在设置中配置 DeepSeek API Key，或切换到本机 Ollama。');
  const request = normalizeBatchSummaryRequest(raw);
  const plan = planBatchSummaryTasks(store.getWorkspace(), request);
  if (plan.tasks.length === 0) throw new Error('所选范围没有需要处理的 AI 内容。可以勾选“重新生成已有导图和画像”，或改选尚未总结或有更新的会话。');
  const snapshot: BatchSummaryJobSnapshot = {
    id: randomUUID(), status: 'running', startedAt: Date.now(),
    provider: config.provider === 'ollama' ? 'ollama' : 'deepseek', model: config.model || (config.provider === 'ollama' ? 'Ollama' : 'DeepSeek'),
    total: plan.tasks.length, completed: 0, succeeded: 0, failed: 0,
    autoSummaryCount: plan.autoSummaryCount, uncoveredMessages: plan.uncoveredMessages,
    current: null, cancelling: false, results: [], request,
  };
  const job: ActiveBatchSummary = { snapshot, tasks: plan.tasks, config, cancelRequested: false };
  activeBatchSummary = job;
  publishBatchSummary(job);
  void runBatchSummaryJob(job).catch((error) => {
    if (activeBatchSummary !== job) return;
    snapshot.lastError = errorMessage(error).slice(0, 500);
    snapshot.stopReason = '批处理引擎异常终止。';
    snapshot.status = 'failed';
    snapshot.current = null;
    snapshot.finishedAt = Date.now();
    publishBatchSummary(job);
  });
  return snapshot;
}

function cancelBatchSummaryJob(): BatchSummaryJobSnapshot | null {
  const job = activeBatchSummary;
  if (!job) return null;
  if (job.snapshot.status === 'running') {
    job.cancelRequested = true;
    job.snapshot.cancelling = true;
    publishBatchSummary(job);
  }
  return job.snapshot;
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
    const ws = structuredClone(store.getWorkspace());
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
    if (!result.reused) syncContextsAfterReport(ws, period, scopeKey, now);
    store.replaceWorkspace(ws);
    return result;
  });

  registerWorkspaceHandler('chat:portrait', async (req: PortraitAction) => {
    const ws = store.getWorkspace();
    const chatPortraits = await changePortrait(ws, req, req.action === 'generate' ? aiConfig() : null);
    store.replaceWorkspace({ ...ws, chatPortraits });
    return chatPortraits;
  });

  registerWorkspaceHandler('chat:portrait-deep', async (req: { chatId: string; memberId: string | null }) => {
    const ws = store.getWorkspace();
    const config = aiConfig();
    if (!config) throw new Error('生成完整详细档案需要先配置 DeepSeek API Key，或切换到本机 Ollama。');
    const chatPortraits = await generateDeepPersonPortraitInWorkspace(ws, req, config, { now: Date.now() });
    store.replaceWorkspace({ ...ws, chatPortraits });
    return chatPortraits;
  });

  registerWorkspaceHandler('chat:portrait-personality', async (req: { chatId: string; memberId: string | null }) => {
    const ws = store.getWorkspace();
    const config = aiConfig();
    if (!config) throw new Error('生成立体人格分析需要先配置 DeepSeek API Key，或切换到本机 Ollama。');
    const chatPortraits = await generatePersonPersonalityInWorkspace(ws, req, config, { now: Date.now() });
    store.replaceWorkspace({ ...ws, chatPortraits });
    return chatPortraits;
  });

  registerWorkspaceHandler('chat:summarize', async (req: ChatSummaryRequest) => {
    const ws = structuredClone(store.getWorkspace());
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
    if (!result.unchanged) store.replaceWorkspace(ws);
    return result;
  });

  registerWorkspaceHandler('chat:correct-summary', async (req: ChatCorrectionChatRequest) => {
    const ws = structuredClone(store.getWorkspace());
    const config = aiConfig();
    if (!config) throw new Error('纠偏对话需要先配置 DeepSeek API Key。');
    const result = await correctDeepSeekChatSummaryInWorkspace(ws, req.chatId, req.message, config, { now: Date.now() });
    store.replaceWorkspace(ws);
    return { workspace: store.getWorkspace(), digest: result.digest, context: result.context, reply: result.reply };
  });

  registerWorkspaceHandler('chat:generate-memory-map', async (req: ChatMemoryMapRequest) => {
    const ws = structuredClone(store.getWorkspace());
    const config = aiConfig();
    if (!config) throw new Error('生成记忆导图需要先配置 DeepSeek API Key。');
    await generateDeepSeekChatMemoryMapInWorkspace(ws, req.chatId, config, { now: Date.now() });
    store.replaceWorkspace(ws);
    return store.getWorkspace();
  });

  registerWorkspaceHandler('chat:expand-memory-map-node', async (req: ChatMemoryMapExpandRequest) => {
    const ws = structuredClone(store.getWorkspace());
    const config = aiConfig();
    if (!config) throw new Error('展开导图节点需要先配置 DeepSeek API Key。');
    await expandDeepSeekChatMemoryMapNodeInWorkspace(ws, req.chatId, req.nodeId, config, { now: Date.now() });
    store.replaceWorkspace(ws);
    return store.getWorkspace();
  });

  registerWorkspaceHandler('growth:generate-portrait', async () => {
    const ws = structuredClone(store.getWorkspace());
    const config = aiConfig();
    if (!config) throw new Error('生成自我画像需要先配置 DeepSeek API Key，或切换为本机 Ollama。');
    await generateDeepSeekSelfPortraitInWorkspace(ws, config, { now: Date.now() });
    store.replaceWorkspace(ws);
    return store.getWorkspace();
  });

  registerHandler('batch:summary-start', async (req: BatchSummaryRequest) => startBatchSummaryJob(req));
  registerHandler('batch:summary-get', () => activeBatchSummary?.snapshot ?? null);
  registerHandler('batch:summary-cancel', () => cancelBatchSummaryJob());

  registerWorkspaceHandler('ask:remove', (id: string) => {
    const ws = structuredClone(store.getWorkspace());
    ws.questions = ws.questions.filter(q => q.id !== id);
    return store.replaceWorkspace(ws);
  });

  registerWorkspaceHandler('ask:send', async (req: AskRequest) => {
    if (!req.question?.trim() || req.question.length > 4000) throw new Error('提问内容请控制在 1 至 4000 个字符。');
    if (!Number.isFinite(req.start) || !Number.isFinite(req.end) || req.start >= req.end) throw new Error('提问日期范围无效。');
    const ws = structuredClone(store.getWorkspace());
    const now = Date.now();
    const scope = { start: req.start, end: req.end, chatIds: req.chatIds };
    const retrieval = retrieveMessages(ws.messages, req.question, scope, ws.chats, 14);
    const config = req.localOnly ? null : aiConfig();
    let entry: QAEntry;
    if (config && retrieval.sources.length > 0 && !retrieval.fallback) {
      entry = await askDeepSeek(ws, req, retrieval, config, now);
      if (entry.engine === 'deepseek') {
        entry.provider = config.provider ?? 'deepseek';
        entry.model = config.model;
      }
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
    ws.questions.push(entry);
    if (ws.questions.length > 60) ws.questions = ws.questions.slice(-60);
    ws.updatedAt = now;
    store.replaceWorkspace(ws);
    return entry;
  });

  registerHandler('reply:suggest', async (req: ReplyRequest) => {
    return suggestRepliesDeepSeek(store.getWorkspace(), req, aiConfig(), Date.now());
  });

  registerWorkspaceHandler('task:save', (req: TaskInput) => {
    const ws = structuredClone(store.getWorkspace());
    saveTask(ws, req, 'task_' + randomUUID());
    return store.replaceWorkspace(ws);
  });

  registerWorkspaceHandler('task:remove', (req: { id: string; updatedAt: number }) => {
    const ws = structuredClone(store.getWorkspace());
    const idx = ws.tasks.findIndex(t => t.id === req.id && t.updatedAt === req.updatedAt);
    if (idx < 0) throw new Error('待办已变更或删除，请重新打开。');
    ws.tasks.splice(idx, 1);
    return store.replaceWorkspace(ws);
  });

  registerWorkspaceHandler('task:update', async (req: { id: string; status: TaskStatus }) => {
    const ws = structuredClone(store.getWorkspace());
    const task = ws.tasks.find((t) => t.id === req.id);
    if (!task) throw new Error('找不到这条工作事项。');
    if (!['todo', 'doing', 'done', 'blocked'].includes(req.status)) throw new Error('无效的状态。');
    task.origin = 'manual';
    task.status = req.status;
    task.updatedAt = Date.now();
    ws.updatedAt = Date.now();
    store.replaceWorkspace(ws);
    return ws;
  });

  registerWorkspaceHandler('archive:create', async (opts: ArchiveOptions) => {
    const stamp = new Date();
    const stampStr = `${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}_${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}`;
    const defaultName = path.basename(opts.defaultFileName || '').replace(/[<>:"|?*]/g, '_') || `拾语归档_${stampStr}.zip`;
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
    const current = structuredClone(store.getWorkspace());
    const record = buildArchive(current, store.mediaDir, opts, outputPath);
    current.exports.unshift(record);
    if (current.exports.length > 30) current.exports = current.exports.slice(0, 30);
    store.replaceWorkspace(current);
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
    if (!fs.statSync(full).isFile() || !/\.(?:pdf|png|jpe?g|gif|webp|bmp|mp3|m4a|wav|ogg|mp4|mov|txt|docx|xlsx|pptx)$/i.test(full)) {
      shell.showItemInFolder(full);
      return;
    }
    const err = await shell.openPath(full);
    if (err) throw new Error(`无法打开附件：${err}`);
  });

  registerHandler('import:pick', async (source?: 'file' | 'wechat' | 'batch', options?: WechatImportRequest) => {
    const epoch = sessionEpoch;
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
        if (epoch !== sessionEpoch) throw new Error('工作区已切换，请重新选择。');
        const token = randomUUID();
        pendingImports.clear();
        pendingImports.set(token, {
          parsed: prepared.parsed,
          createdAt: Date.now(),
          wechat: {
            dbDir: prepared.dbDir,
            accountName: prepared.accountName,
            chatUsernames: prepared.parsed.chats.map((chat) => chat.sourceUsername).filter((name): name is string => !!name),
            signatures: prepared.signatures,
          },
        });
        expirePreview(token);
        const preview = previewFromParsed(prepared.parsed, store.getWorkspace(), token);
        preview.sourceKind = 'wechat-local';
        preview.watchable = false;
        return { canceled: false, preview };
      } finally {
        wechatImportRunning = false;
      }
    }
    let selection: ExportSelection;
    let parsed: ParsedImport;
    if (source === 'batch') {
      const session = batchSession;
      if (!session || !options || session.id !== options.selectionId) throw new Error('批量选择已过期，请重新选择文件。');
      selection = { ...session.selection, options };
      verifySelection(selection);
      parsed = filterExport(session.parsed, options);
      batchSession = undefined;
    } else {
      const selected = await chooseExports(false);
      if (!selected) return { canceled: true };
      selection = selected;
      parsed = await readExports(selection, false);
    }
    if (epoch !== sessionEpoch) throw new Error('工作区已切换，请重新选择文件。');
    const token = randomUUID();
    pendingImports.clear();
    pendingImports.set(token, { parsed, selection, createdAt: Date.now() });
    expirePreview(token);
    const preview = previewFromParsed(parsed, store.getWorkspace(), token);
    preview.watchable = !parsed.isShiyuArchive && selection.options?.endMs === undefined;
    return { canceled: false, preview };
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
    if (pending.selection) verifySelection(pending.selection);
    const knownWechatSelf = pending.parsed.sourceKind === 'wechat-local' && pending.parsed.suggestedSelfId === req.selfSenderId;
    const ws = store.getWorkspace();
    const disposableDemo = ws.demo && !ws.tasks.some(t => t.origin === 'manual');
    if (req.replaceDemo && !disposableDemo && (ws.messages.length || ws.tasks.length || ws.reports.length || ws.questions.length) && req.confirmReplace !== true) {
      throw new Error('替换会清除原记录、报告和待办，请先确认。');
    }
    if (!senderExists && !knownWechatSelf && req.selfSenderId !== '__none__' && req.selfSenderId !== '__marked__') {
      throw new Error('本人身份不在文件中，请重新选择。');
    }
    if (req.watchFile && (!pending.selection || pending.parsed.isShiyuArchive || pending.selection.options?.endMs !== undefined)) {
      throw new Error('只能跟踪未设置结束时间的普通导出文件。');
    }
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
        category: req.category,
        now,
      });
      if (pending.wechat) {
        const selected = pending.wechat.chatUsernames;
        const reuse = !req.replaceDemo && !!previousSync?.enabled && isLocalWechatSync(previousSync) && previousSync.dbDir === pending.wechat.dbDir;
        result.workspace.wechatSync = {
          source: 'wechat-local',
          enabled: true,
          dbDir: pending.wechat.dbDir,
          accountName: pending.wechat.accountName,
          chatUsernames: [...new Set([...(reuse ? previousSync!.chatUsernames : []), ...selected])],
          cursorMs: reuse ? previousSync!.cursorMs : now - 120_000,
          lastSyncAt: now,
          signatures: pending.wechat.signatures,
        };
      } else if (req.watchFile && pending.selection) {
        const selection = pending.selection;
        result.workspace.wechatSync = {
          source: 'export-file',
          enabled: true, dbDir: 'session', accountName: pending.parsed.fileName,
          chatUsernames: pending.parsed.chats.map(chatKey), cursorMs: selection.options?.startMs || 0, lastSyncAt: now,
        };
      }
      copiedTargets = copyImportMediaToLive(stagingMediaDir, store.mediaDir);
      store.replaceWorkspace(result.workspace);
      if (req.replaceDemo) {
        try { cleanupUnreferencedMedia(store.getWorkspace(), store.mediaDir); } catch { /* old files can be cleaned later */ }
      }
      if (req.replaceDemo) forgetSelections();
      if (pending.wechat) watcher = undefined;
      if (req.watchFile && pending.selection) {
        const selection = pending.selection;
        watcher = {
          selection: { ...selection, options: { ...selection.options, chatUsernames: pending.parsed.chats.map(chatKey) } },
          selfSenderId: req.selfSenderId,
        };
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
    if (batchSession?.id === req.token) batchSession = undefined;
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
    const url = new URL(provider === 'ollama' ? req.ollamaBaseUrl! : req.baseUrl);
    if (url.username || url.password || url.search || url.hash) throw new Error('服务地址不能包含账号、密码、查询参数或锚点。');
    if (provider === 'deepseek' && url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('远程 API 地址请使用 HTTPS，防止密钥和聊天明文传输。');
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

  registerWorkspaceHandler('workspace:reset-demo', () => {
    const ws = store.resetDemo();
    forgetSelections();
    restartWechatAutoSync();
    return ws;
  });

  registerWorkspaceHandler('workspace:clear', () => {
    const ws = store.clearAll();
    forgetSelections();
    restartWechatAutoSync();
    return ws;
  });

  registerHandler('wechat:list-chats', async () => {
    if (wechatImportRunning) throw new Error('正在读取微信数据库，请稍等片刻。');
    return listWechatChats();
  });

  registerHandler('import:list-files', async () => {
    const epoch = sessionEpoch;
    batchSession = undefined;
    const selection = await chooseExports(true);
    if (!selection) return null;
    const parsed = await readExports(selection, true);
    if (epoch !== sessionEpoch) throw new Error('工作区已切换，请重新选择。');
    const id = randomUUID();
    batchSession = { id, parsed, selection, createdAt: Date.now() };
    expirePreview(id);
    return {
      selectionId: id, accountName: parsed.fileName,
      chats: parsed.chats.map(c => ({
        name: c.name, username: chatKey(c), sourceLabel: c.sourceUsername,
        kind: c.kind, count: c.messages.length, start: c.messages[0].timestamp, end: c.messages.at(-1)!.timestamp,
      })),
    };
  });

  registerWorkspaceHandler('wechat:set-sync', (enabled: boolean) => {
    const ws = structuredClone(store.getWorkspace());
    const sync = ws.wechatSync;
    if (!sync) throw new Error('还没有可自动同步的来源。');
    const local = isLocalWechatSync(sync);
    if (!local && !watcher) throw new Error('请重新选择导出文件并勾选跟踪。');
    sync.enabled = !!enabled;
    delete sync.lastError;
    const saved = store.replaceWorkspace(ws);
    if (local) restartWechatAutoSync();
    return saved;
  });

  registerHandler('exports:refresh', async () => {
    const state = store.getWorkspace().wechatSync;
    if (!state) throw new Error('请先导入本机微信或选择要跟踪的导出文件。');
    if (isLocalWechatSync(state)) {
      const added = await enqueueWorkspaceTask(() => refreshWechatLocal(true));
      return { added, workspace: store.getWorkspace() };
    }
    if (!watcher) throw new Error('请先选择文件并勾选跟踪。');
    const added = await enqueueWorkspaceTask(() => refreshExports(true));
    return { added, workspace: store.getWorkspace() };
  });

  registerWorkspaceHandler('workspace:backup', async () => {
    const d = new Date();
    const name = `拾语工作区备份_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '导出工作区备份',
      defaultPath: path.join(app.getPath('downloads'), name),
      filters: [{ name: '拾语工作区备份', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const current = store.getWorkspace();
    const backup: WorkspaceBackup = {
      kind: 'shiyu-workspace-backup',
      version: 1,
      exportedAt: Date.now(),
      workspace: isLocalWechatSync(current.wechatSync) ? current : { ...current, wechatSync: undefined },
    };
    fs.writeFileSync(res.filePath, JSON.stringify(backup), 'utf8');
    return { canceled: false, path: res.filePath };
  });

  registerWorkspaceHandler('workspace:restore-backup', async () => {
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
      if (!isLocalWechatSync(backup.workspace.wechatSync)) delete backup.workspace.wechatSync;
      const ws = store.replaceWorkspace(backup.workspace);
      forgetSelections();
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
    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (win.isFullScreen()) {
      win.setFullScreen(false);
    } else if (process.platform === 'win32') {
      // Keep the rounded transparent shell on Windows 10/11. This window style does not
      // report isMaximized() reliably, so maximize/restore is driven by our own bounds.
      if (roundedMaximized) {
        roundedMaximized = false;
        if (roundedRestoreBounds) win.setBounds(roundedRestoreBounds);
        roundedRestoreBounds = null;
      } else {
        roundedRestoreBounds = win.getBounds();
        roundedMaximized = true;
        win.setBounds(screen.getDisplayMatching(roundedRestoreBounds).workArea);
      }
      sendWindowState();
    } else if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  });

  registerHandler('window:close', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });

  registerHandler('window:state', readWindowState);
}

function readWindowState() {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  return {
    maximized: roundedMaximized || !!win?.isMaximized(), fullscreen: !!win?.isFullScreen(),
    minimized: !!win?.isMinimized(), visible: !!win?.isVisible(), tray: !!tray,
  };
}

function sendWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send('window:state-changed', readWindowState());
}

// Only the current session holds user-chosen paths. A backup can never authorize reads.
let exportTimer: NodeJS.Timeout | undefined;
let checkPending = false;

async function refreshExports(force: boolean): Promise<number> {
  const current = watcher;
  const initial = store.getWorkspace();
  if (!current || !initial.wechatSync || (!force && !initial.wechatSync.enabled)) return 0;
  const signature = fileSignature(current.selection.files);
  if (!force && current.selection.signature === signature && !initial.wechatSync.lastError) return 0;
  const selection = { ...current.selection, signature };
  const parsed = await readExports(selection, true);
  if (watcher !== current) return 0;
  const draft = structuredClone(initial);
  const result = commitParsedImport(draft, store.mediaDir, parsed, { selfSenderId: current.selfSenderId });
  draft.wechatSync!.lastSyncAt = Date.now();
  delete draft.wechatSync!.lastError;
  store.replaceWorkspace(draft);
  current.selection = selection;
  notifyWorkspaceChanged(result.importedMessages);
  return result.importedMessages;
}

function notifyWorkspaceChanged(added: number) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send('workspace:changed', { workspace: store.getWorkspace(), source: 'wechat-sync', added, at: Date.now() });
  } catch { /* window closed */ }
}

/**
 * Local WeChat auto-sync runs every 5 seconds. Sending the whole 170+ MB
 * workspace on each new message stalls both IPC serialization and React.
 * Send only the appended rows plus sync metadata; the renderer merges them.
 */
function notifyWechatSyncChanged(added: number, addedMessages: Message[] = []) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const ws = store.getWorkspace();
    mainWindow.webContents.send('workspace:changed', {
      source: 'wechat-sync', added, at: Date.now(),
      delta: { messages: addedMessages, sync: ws.wechatSync, updatedAt: ws.updatedAt },
    });
  } catch { /* window closed */ }
}

function checkExports() {
  if (checkPending || !watcher || !store.getWorkspace().wechatSync?.enabled) return;
  checkPending = true;
  void enqueueWorkspaceTask(async () => {
    try {
      await refreshExports(false);
    } catch (error) {
      const draft = structuredClone(store.getWorkspace());
      const sync = draft.wechatSync;
      if (!sync || !watcher) return;
      const message = errorMessage(error);
      if (sync.lastError === message) return;
      sync.lastError = message;
      store.replaceWorkspace(draft);
      notifyWorkspaceChanged(0);
    }
  }).catch(() => console.warn('文件更新未保存')).finally(() => { checkPending = false; });
}

/* ---------- Local WeChat incremental auto-sync ---------- */

const WECHAT_SYNC_INTERVAL_MS = 5000;
const WECHAT_SYNC_ERROR_DELAY_MS = 15000;
let wechatSyncTimer: NodeJS.Timeout | null = null;
let wechatSyncRunning = false;
let wechatSyncEpoch = 0;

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
  wechatSyncTimer.unref?.();
}

/** Start (or restart) local WeChat polling from the persisted sync state. */
function restartWechatAutoSync(): void {
  stopWechatAutoSync();
  const ws = store.getWorkspace();
  const sync = ws.wechatSync;
  if (!sync?.enabled || !isLocalWechatSync(sync) || sync.chatUsernames.length === 0) return;
  if (!ws.chats.some((chat) => chat.sourceUsername)) return;
  scheduleWechatAutoSync(3500, wechatSyncEpoch);
}

/** Caller must hold the workspace task queue except when called from the sync tick wrapper. */
async function refreshWechatLocal(manual = false): Promise<number> {
  const initial = store.getWorkspace();
  const sync = initial.wechatSync;
  if (!sync || !isLocalWechatSync(sync) || (!sync.enabled && !manual) || sync.chatUsernames.length === 0) return 0;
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
    // A failed read (WeChat restart/moved data/key rotation) forces fresh key extraction next time.
    clearWechatKeyCache();
    throw error;
  }
  const latest = store.getWorkspace();
  const live = latest.wechatSync;
  if (!live || !isLocalWechatSync(live) || live.dbDir !== sync.dbDir) return 0;
  if (!live.enabled && !manual) return 0;
  live.signatures = result.signatures;
  live.cursorMs = Math.max(live.cursorMs, result.cursorMs);
  const parsed = result.parsed;
  let added = 0;
  let addedMessages: Message[] = [];
  if (parsed && result.messageCount > 0) {
    const merged = mergeWechatUpdatesIntoWorkspace(latest, parsed.chats);
    added = merged.added;
    addedMessages = merged.addedMessages;
  }
  if (parsed) {
    if (added > 0) {
      live.lastSyncAt = Date.now();
      delete live.lastError;
      store.save();
      notifyWechatSyncChanged(added, addedMessages);
    } else if (live.lastError) {
      delete live.lastError;
      store.save();
      notifyWechatSyncChanged(0);
    } else {
      // Persist the new signatures/cursor only when a changed shard was processed,
      // not on every idle poll. This avoids rewriting workspace.json every 5 seconds.
      store.save();
    }
  }
  return added;
}

async function runWechatAutoSyncTick(epoch: number): Promise<void> {
  if (epoch !== wechatSyncEpoch) return;
  if (wechatSyncRunning) {
    scheduleWechatAutoSync(2000, epoch);
    return;
  }
  const initial = store.getWorkspace().wechatSync;
  if (!initial?.enabled || !isLocalWechatSync(initial) || initial.chatUsernames.length === 0) return;
  wechatSyncRunning = true;
  let delay = WECHAT_SYNC_INTERVAL_MS;
  try {
    await enqueueWorkspaceTask(async () => {
      if (epoch !== wechatSyncEpoch) return;
      await refreshWechatLocal(false);
    });
  } catch (error) {
    delay = WECHAT_SYNC_ERROR_DELAY_MS;
    await enqueueWorkspaceTask(async () => {
      const ws = store.getWorkspace();
      const sync = ws.wechatSync;
      if (!sync?.enabled || !isLocalWechatSync(sync) || epoch !== wechatSyncEpoch) return;
      const message = errorMessage(error).slice(0, 400);
      if (sync.lastError === message) return;
      sync.lastError = message;
      store.save();
      notifyWechatSyncChanged(0);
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
  // A fresh window starts in the normal (non-maximized) state.
  roundedMaximized = false;
  roundedRestoreBounds = null;
  // Transparent frameless windows do not reliably support native zoom and resizing.
  const { width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  // Windows gets the original floating rounded shell (rounded CSS frame inside a transparent
  // frameless window). macOS keeps its native window shape and the validated 1.2 sizing.
  const roundedShell = process.platform === 'win32';
  const win = new BrowserWindow({
    width: Math.min(1480, Math.floor(width * 0.94)),
    height: Math.min(940, Math.floor(height * 0.94)),
    minWidth: Math.min(1024, Math.floor(width * 0.94)),
    minHeight: Math.min(640, Math.floor(height * 0.94)),
    show: false,
    frame: false,
    transparent: roundedShell,
    resizable: true,
    minimizable: true,
    maximizable: true,
    backgroundColor: roundedShell ? '#00000000' : '#eef2f7',
    // On Windows the transparent frameless window shows its own shadow outside the
    // rounded CSS shell as a grey rectangular halo; the user wants a transparent
    // rim instead. macOS keeps the native window shadow.
    hasShadow: !roundedShell,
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
  // Normal minimize must keep the taskbar / Dock entry. Only the tray menu hides it.
  const publishState = () => {
    if (win !== mainWindow || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send('window:state-changed', readWindowState());
  };
  win.on('maximize', publishState);
  win.on('unmaximize', publishState);
  win.on('minimize', publishState);
  win.on('restore', publishState);
  win.on('enter-full-screen', publishState);
  win.on('leave-full-screen', publishState);
  win.on('show', publishState);
  win.on('hide', publishState);
  win.on('resized', publishState);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isDev && new URL(url).origin === new URL(process.env.VITE_DEV_SERVER_URL!).origin) return;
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
      throw new Error('系统安全存储不可用，无法保存密钥。');
    },
    decrypt: (enc) => {
      const buf = Buffer.from(enc, 'base64');
      if (safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(buf);
      throw new Error('系统安全存储不可用。');
    },
  });
  store.init();
  if (!isLocalWechatSync(store.getWorkspace().wechatSync)) delete store.getWorkspace().wechatSync;
  setupProtocol();
  registerIpc();
  createWindow();
  createTray();
  exportTimer = setInterval(checkExports, 10_000);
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
  if (exportTimer) clearInterval(exportTimer);
  stopWechatAutoSync();
  forgetSelections();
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
