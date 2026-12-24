import { validPortraits } from '../shared/people';
import fs from 'node:fs';
import path from 'node:path';
import type {
  SettingsPublic,
  SettingsStored,
  Workspace,
} from '../shared/types';
import { createDemoWorkspace } from './seed';

export interface AppStoreOptions {
  dataDir: string;
  demoMediaSourceDir: string;
  encrypt?: (plain: string) => string;
  decrypt?: (encrypted: string) => string;
  now?: number;
}

const DEFAULT_SETTINGS: SettingsStored = {
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen3:8b',
  maskBeforeSend: true,
};

// DeepSeek retired the old chat/reasoner names on 2026-07-24. Legacy names still
// route to the new API for a while, but the settings UI and docs now use the
// official names: deepseek-flash and deepseek-v4-pro.
const LEGACY_MODEL_ALIASES: Record<string, string> = {
  'deepseek-chat': 'deepseek-flash',
  'deepseek-reasoner': 'deepseek-v4-pro',
};

export function migrateModelName(model: string): string {
  return LEGACY_MODEL_ALIASES[model] || model;
}

function emptyWorkspace(now: number): Workspace {
  return {
    version: 1,
    demo: false,
    selfId: 'self',
    selfName: '我',
    chats: [],
    messages: [],
    tasks: [],
    contexts: {},
    digests: [],
    reports: [],
    questions: [],
    exports: [],
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeWorkspace(ws: Workspace): Workspace {
  return {
    ...ws,
    version: ws.version || 1,
    demo: !!ws.demo,
    chats: ws.chats || [],
    messages: ws.messages || [],
    tasks: ws.tasks || [],
    contexts: ws.contexts || {},
    digests: ws.digests || [],
    reports: ws.reports || [],
    questions: ws.questions || [],
    exports: ws.exports || [],
  };
}

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function invalidWorkspace(reason: string): never {
  throw new Error(`聊天数据格式不完整：${reason}`);
}

const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const stringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
const oneOf = (value: unknown, options: readonly string[]) => typeof value === 'string' && options.includes(value);

function validProgressItem(item: any): boolean {
  return isRecord(item) && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.detail === 'string'
    && oneOf(item.status, ['done', 'doing', 'todo', 'blocked']) && stringArray(item.evidenceIds)
    && (item.owner === undefined || typeof item.owner === 'string')
    && (item.dueLabel === undefined || typeof item.dueLabel === 'string')
    && (item.project === undefined || typeof item.project === 'string')
    && (item.dueAt === undefined || finiteNumber(item.dueAt));
}

function validKeyPoint(item: any): boolean {
  return isRecord(item) && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.detail === 'string'
    && stringArray(item.evidenceIds) && typeof item.category === 'string'
    && oneOf(item.importance, ['high', 'medium', 'low']) && typeof item.isNew === 'boolean';
}

function validHighlight(item: any): boolean {
  return isRecord(item) && typeof item.title === 'string' && typeof item.text === 'string' && typeof item.messageId === 'string'
    && typeof item.senderName === 'string' && typeof item.tag === 'string' && finiteNumber(item.timestamp);
}

function validReport(report: any): boolean {
  if (!isRecord(report)) return false;
  if (!['day', 'week', 'month', 'year', 'custom'].includes(report.periodType)) return false;
  if (!['local', 'deepseek'].includes(report.engine)) return false;
  if (![report.id, report.periodKey, report.scopeKey, report.chatScopeLabel, report.title, report.headline, report.overview,
    report.keyTakeaway, report.contextNote].every((value) => typeof value === 'string')) return false;
  if (![report.start, report.end, report.generatedAt, report.messageCount, report.deltaCount, report.sourceMaxTs, report.version]
    .every(finiteNumber)) return false;
  if (!stringArray(report.chatIds) || !stringArray(report.newContent) || !stringArray(report.risks) || !stringArray(report.sourceMessageIds)) return false;
  if (report.coveredMessageIds !== undefined && !stringArray(report.coveredMessageIds)) return false;
  if (!Array.isArray(report.progress) || !report.progress.every(validProgressItem)) return false;
  if (!Array.isArray(report.keyPoints) || !report.keyPoints.every(validKeyPoint)) return false;
  if (!Array.isArray(report.highlights) || !report.highlights.every(validHighlight)) return false;
  if (!Array.isArray(report.topics) || !report.topics.every((topic: any) => isRecord(topic) && typeof topic.name === 'string' && finiteNumber(topic.weight) && finiteNumber(topic.count))) return false;
  if (!Array.isArray(report.keywords) || !report.keywords.every((keyword: any) => isRecord(keyword) && typeof keyword.word === 'string' && finiteNumber(keyword.count))) return false;
  const trend = report.trend;
  if (!isRecord(trend) || !oneOf(trend.direction, ['up', 'down', 'stable']) || !oneOf(trend.risk, ['low', 'medium', 'high'])
    || !finiteNumber(trend.messageDelta) || !finiteNumber(trend.sentimentDelta) || !finiteNumber(trend.predictedMessages)
    || typeof trend.nextPeriodLabel !== 'string' || typeof trend.forecast !== 'string' || !stringArray(trend.drivers)) return false;
  const sentiment = report.sentiment;
  if (!isRecord(sentiment) || !['positive', 'neutral', 'negative', 'temperature', 'warmth', 'stress'].every((key) => finiteNumber(sentiment[key]))
    || typeof sentiment.toneLabel !== 'string' || typeof sentiment.note !== 'string' || !Array.isArray(sentiment.daily)) return false;
  if (!sentiment.daily.every((day: any) => isRecord(day) && typeof day.date === 'string' && finiteNumber(day.value) && finiteNumber(day.volume))) return false;
  if (sentiment.previousTemperature !== undefined && !finiteNumber(sentiment.previousTemperature)) return false;
  return true;
}

function validMapNode(node: any, depth = 0): boolean {
  if (!isRecord(node) || depth > 12 || typeof node.id !== 'string' || typeof node.title !== 'string') return false;
  if (node.summary !== undefined && typeof node.summary !== 'string') return false;
  if (node.evidenceIds !== undefined && !stringArray(node.evidenceIds)) return false;
  if (node.children !== undefined && (!Array.isArray(node.children) || !node.children.every((child: any) => validMapNode(child, depth + 1)))) return false;
  return true;
}

function validContext(context: any): boolean {
  if (!isRecord(context) || typeof context.chatId !== 'string' || typeof context.rollingSummary !== 'string'
    || !finiteNumber(context.coveredUntil) || !finiteNumber(context.coveredMessageCount)
    || !finiteNumber(context.version) || typeof context.initialComplete !== 'boolean') return false;
  if (context.selfSummary !== undefined && typeof context.selfSummary !== 'string') return false;
  if (context.correctionNotes !== undefined && (!Array.isArray(context.correctionNotes)
    || !context.correctionNotes.every((note: any) => isRecord(note) && typeof note.id === 'string'
      && typeof note.text === 'string' && finiteNumber(note.createdAt)))) return false;
  if (context.correctionTurns !== undefined && (!Array.isArray(context.correctionTurns)
    || !context.correctionTurns.every((turn: any) => isRecord(turn) && typeof turn.id === 'string'
      && oneOf(turn.role, ['user', 'assistant']) && typeof turn.text === 'string' && finiteNumber(turn.createdAt)))) return false;
  if (context.memoryMap !== undefined) {
    const map = context.memoryMap;
    if (!isRecord(map) || typeof map.rootTitle !== 'string' || !finiteNumber(map.generatedAt)
      || !Array.isArray(map.branches) || !map.branches.every((branch: any) => validMapNode(branch))) return false;
  }
  if (context.coveredMessageIds !== undefined && !stringArray(context.coveredMessageIds)) return false;
  if (context.updatedAt !== null && !finiteNumber(context.updatedAt)) return false;
  if (!Array.isArray(context.facts) || !context.facts.every((fact: any) => isRecord(fact) && typeof fact.id === 'string'
    && typeof fact.text === 'string' && oneOf(fact.kind, ['person', 'preference', 'event', 'topic']) && finiteNumber(fact.addedAt))) return false;
  return stringArray(context.themes);
}

function validDigest(digest: any): boolean {
  if (!isRecord(digest) || typeof digest.id !== 'string' || typeof digest.chatId !== 'string'
    || !finiteNumber(digest.createdAt) || !finiteNumber(digest.fromTs) || !finiteNumber(digest.toTs) || !finiteNumber(digest.messageCount)
    || !['local', 'deepseek'].includes(digest.engine) || !['baseline', 'incremental'].includes(digest.mode)
    || typeof digest.headline !== 'string' || typeof digest.summary !== 'string'
    || typeof digest.sentimentLabel !== 'string' || !finiteNumber(digest.temperature)
    || !stringArray(digest.newTopics) || !stringArray(digest.nextFocus) || !stringArray(digest.evidenceIds)) return false;
  if (digest.selfSummary !== undefined && typeof digest.selfSummary !== 'string') return false;
  if (digest.editedAt !== undefined && !finiteNumber(digest.editedAt)) return false;
  return Array.isArray(digest.keyPoints) && digest.keyPoints.every((point: any) => isRecord(point) && typeof point.title === 'string'
    && typeof point.detail === 'string' && typeof point.isNew === 'boolean' && stringArray(point.evidenceIds));
}

/** Validate data arriving from disk or a workspace backup before the UI depends on it. */
export function validateWorkspace(raw: unknown): Workspace {
  if (!isRecord(raw)) invalidWorkspace('最外层不是对象');
  if (!Array.isArray(raw.chats) || !Array.isArray(raw.messages)) invalidWorkspace('缺少聊天或消息列表');
  if (!raw.chats.every((c: unknown) => isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string'
    && (c.sourceUsername === undefined || typeof c.sourceUsername === 'string'))) invalidWorkspace('聊天列表中有无效项目');
  if (!raw.messages.every((m: unknown) => isRecord(m)
    && typeof m.id === 'string' && typeof m.chatId === 'string'
    && typeof m.senderName === 'string' && typeof m.type === 'string'
    && (m.sourceId === undefined || typeof m.sourceId === 'string')
    && (m.mediaRef === undefined || (typeof m.mediaRef === 'string' && !path.isAbsolute(m.mediaRef) && !m.mediaRef.replaceAll('\\', '/').split('/').includes('..')))
    && (m.url === undefined || typeof m.url === 'string')
    && typeof m.text === 'string' && finiteNumber(m.timestamp))) invalidWorkspace('消息列表中有无效项目');
  const chatIds = new Set(raw.chats.map((c: any) => c.id));
  if (chatIds.size !== raw.chats.length || new Set(raw.messages.map((m: any) => m.id)).size !== raw.messages.length)
    invalidWorkspace('聊天或消息标识重复');
  if (raw.messages.some((m: any) => !chatIds.has(m.chatId))) invalidWorkspace('消息引用的聊天不存在');
  for (const key of ['tasks', 'reports', 'digests', 'questions', 'exports'] as const) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) invalidWorkspace(`${key} 不是列表`);
  }
  if (raw.contexts !== undefined && !isRecord(raw.contexts)) invalidWorkspace('聊天上下文格式无效');
  if (raw.selfName !== undefined && typeof raw.selfName !== 'string') invalidWorkspace('用户名称格式无效');
  if (raw.selfId !== undefined && typeof raw.selfId !== 'string') invalidWorkspace('用户标识格式无效');
  if (raw.demoExplicit !== undefined && typeof raw.demoExplicit !== 'boolean') invalidWorkspace('示例数据标记格式无效');
  if (raw.chatPortraits !== undefined && !validPortraits(raw.chatPortraits, raw.messages)) invalidWorkspace('人物画像或原文归属无效');
  if (raw.selfPortrait !== undefined && !validSelfPortrait(raw.selfPortrait)) invalidWorkspace('自我画像格式无效');
  if (Array.isArray(raw.tasks)) {
    if (!raw.tasks.every((t: unknown) => isRecord(t) && typeof t.id === 'string' && typeof t.title === 'string'
      && typeof t.detail === 'string' && oneOf(t.status, ['todo', 'doing', 'done', 'blocked'])
      && (t.dueAt === undefined || finiteNumber(t.dueAt))
      && (t.owner === undefined || typeof t.owner === 'string') && (t.project === undefined || typeof t.project === 'string')
      && Array.isArray(t.sourceMessageIds) && t.sourceMessageIds.every((id: unknown) => typeof id === 'string'))) invalidWorkspace('待办事项中有无效项目');
  }
  if (Array.isArray(raw.reports) && !raw.reports.every(validReport)) invalidWorkspace('总结报告中有无效项目');
  if (Array.isArray(raw.digests) && !raw.digests.every(validDigest)) invalidWorkspace('聊天总结中有无效项目');
  if (raw.contexts !== undefined) {
    for (const context of Object.values(raw.contexts as Record<string, any>)) {
      if (!validContext(context)) invalidWorkspace('聊天上下文中有无效项目');
    }
  }
  if (Array.isArray(raw.questions)) {
    if (!raw.questions.every((q: unknown) => isRecord(q)
      && typeof q.id === 'string' && typeof q.question === 'string' && typeof q.answer === 'string'
      && (q.model === undefined || typeof q.model === 'string') && finiteNumber(q.createdAt) && oneOf(q.engine, ['local', 'deepseek'])
      && Array.isArray(q.citedMessageIds) && q.citedMessageIds.every((id: unknown) => typeof id === 'string')
      && stringArray(q.followUps) && isRecord(q.scope)
      && finiteNumber(q.scope.start) && finiteNumber(q.scope.end) && typeof q.scope.label === 'string'
      && (q.scope.chatIds === null || stringArray(q.scope.chatIds)))) invalidWorkspace('提问记录中有无效项目');
  }
  if (Array.isArray(raw.exports)) {
    if (!raw.exports.every((e: unknown) => isRecord(e) && typeof e.fileName === 'string' && typeof e.path === 'string')) invalidWorkspace('导出记录中有无效项目');
  }
  if (raw.wechatSync !== undefined) {
    const sync = raw.wechatSync;
    if (!isRecord(sync) || typeof sync.enabled !== 'boolean' || typeof sync.dbDir !== 'string'
      || (sync.source !== undefined && sync.source !== 'wechat-local' && sync.source !== 'export-file')
      || typeof sync.accountName !== 'string' || !stringArray(sync.chatUsernames) || !finiteNumber(sync.cursorMs)
      || (sync.lastSyncAt !== undefined && !finiteNumber(sync.lastSyncAt))
      || (sync.lastError !== undefined && typeof sync.lastError !== 'string')
      || (sync.signatures !== undefined && (!isRecord(sync.signatures) || !Object.values(sync.signatures).every((v) => typeof v === 'string')))) {
      invalidWorkspace('微信同步状态格式无效');
    }
  }
  return normalizeWorkspace(raw as unknown as Workspace);
}

function validPortraitItems(value: unknown, allowExample: boolean): boolean {
  return Array.isArray(value) && value.every((item: any) => isRecord(item)
    && typeof item.title === 'string' && typeof item.summary === 'string'
    && (!allowExample || item.example === undefined || typeof item.example === 'string'));
}

function validSelfPortrait(raw: any): boolean {
  if (!isRecord(raw) || !finiteNumber(raw.generatedAt) || typeof raw.headline !== 'string' || typeof raw.overview !== 'string') return false;
  if (!finiteNumber(raw.sourceChatCount) || !finiteNumber(raw.sourceSummaryCount)) return false;
  if (!validPortraitItems(raw.traits, false) || !validPortraitItems(raw.strengths, true) || !validPortraitItems(raw.growthAreas, true)) return false;
  if (!Array.isArray(raw.relationships) || !raw.relationships.every((item: any) => isRecord(item)
    && typeof item.chat === 'string' && typeof item.otherIdentity === 'string'
    && typeof item.yourIdentity === 'string' && typeof item.dynamic === 'string')) return false;
  if (!stringArray(raw.communicationPatterns)) return false;
  if (!validPortraitItems(raw.practices, true)) return false;
  if (raw.deepDives !== undefined) {
    if (!Array.isArray(raw.deepDives) || raw.deepDives.length > 12) return false;
    if (!raw.deepDives.every((item: any) => isRecord(item) && typeof item.dimension === 'string'
      && (item.lens === undefined || typeof item.lens === 'string')
      && typeof item.insight === 'string' && typeof item.evidence === 'string'
      && typeof item.mechanism === 'string' && (item.nuance === undefined || typeof item.nuance === 'string')
      && typeof item.impact === 'string' && typeof item.action === 'string')) return false;
  }
  if (raw.futureOutlook !== undefined) {
    const future = raw.futureOutlook;
    if (!isRecord(future) || typeof future.trajectory !== 'string'
      || !stringArray(future.turningPoints) || !stringArray(future.compass)
      || !Array.isArray(future.scenarios) || !future.scenarios.every((item: any) => isRecord(item)
        && typeof item.horizon === 'string' && typeof item.title === 'string'
        && typeof item.ifThen === 'string' && typeof item.signals === 'string')) return false;
  }
  const play = raw.replyPlaybook;
  if (!isRecord(play) || !stringArray(play.pauseSteps) || !stringArray(play.avoid)) return false;
  if (!Array.isArray(play.angles) || !play.angles.every((item: any) => isRecord(item) && typeof item.name === 'string' && typeof item.hint === 'string')) return false;
  if (!Array.isArray(play.nextLines) || !play.nextLines.every((item: any) => isRecord(item) && typeof item.when === 'string'
    && typeof item.say === 'string' && (item.why === undefined || typeof item.why === 'string'))) return false;
  if (!Array.isArray(play.techniques) || !play.techniques.every((item: any) => isRecord(item) && typeof item.name === 'string' && typeof item.how === 'string')) return false;
  return true;
}

export class AppStore {
  readonly dataDir: string;
  readonly mediaDir: string;
  readonly workspacePath: string;
  readonly workspaceBackupPath: string;
  readonly settingsPath: string;
  private demoMediaSourceDir: string;
  private encryptFn?: (plain: string) => string;
  private decryptFn?: (encrypted: string) => string;
  private now: () => number;
  private workspace!: Workspace;
  private settings!: SettingsStored;

  constructor(opts: AppStoreOptions) {
    this.dataDir = opts.dataDir;
    this.mediaDir = path.join(opts.dataDir, 'media');
    this.workspacePath = path.join(opts.dataDir, 'workspace.json');
    this.workspaceBackupPath = path.join(opts.dataDir, 'workspace.backup.json');
    this.settingsPath = path.join(opts.dataDir, 'settings.json');
    this.demoMediaSourceDir = opts.demoMediaSourceDir;
    this.encryptFn = opts.encrypt;
    this.decryptFn = opts.decrypt;
    this.now = () => opts.now ?? Date.now();
  }

  init(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.recoverImportDirectories();
    fs.mkdirSync(this.mediaDir, { recursive: true });
    this.settings = this.readSettings();
    this.workspace = this.readWorkspace();
    try { fs.copyFileSync(this.workspacePath, this.workspaceBackupPath); } catch { /* backup is best effort */ }
  }

  private recoverImportDirectories(): void {
    try {
      const entries = fs.readdirSync(this.dataDir);
      const previous = entries.filter((name) => name.startsWith('media.previous-'));
      if (!fs.existsSync(this.mediaDir) && previous.length > 0) {
        previous.sort();
        const latest = previous[previous.length - 1];
        fs.renameSync(path.join(this.dataDir, latest), this.mediaDir);
      }
      for (const name of entries) {
        if (name.startsWith('media.importing-')) {
          try { fs.rmSync(path.join(this.dataDir, name), { recursive: true, force: true }); } catch { /* best effort */ }
        }
      }
      // Older builds could leave a media.previous-* folder after a crash. Keep it when
      // the main media folder exists: it is the only remaining copy of the old workspace's
      // attachments and may be needed for manual recovery.
    } catch {
      // Directory recovery is best effort; normal data loading still runs below.
    }
  }

  private readSettings(): SettingsStored {
    if (!fs.existsSync(this.settingsPath)) return { ...DEFAULT_SETTINGS };
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) as Partial<SettingsStored>;
      return {
        provider: raw.provider === 'ollama' ? 'ollama' : 'deepseek',
        baseUrl: raw.baseUrl || DEFAULT_SETTINGS.baseUrl,
        model: migrateModelName(raw.model || DEFAULT_SETTINGS.model),
        ollamaBaseUrl: raw.ollamaBaseUrl || DEFAULT_SETTINGS.ollamaBaseUrl,
        ollamaModel: raw.ollamaModel || DEFAULT_SETTINGS.ollamaModel,
        maskBeforeSend: raw.maskBeforeSend !== false,
        apiKeyEnc: raw.apiKeyEnc,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  private readWorkspace(): Workspace {
    let mainDamaged = false;
    if (fs.existsSync(this.workspacePath)) {
      let loaded: Workspace | null = null;
      try {
        const raw = JSON.parse(fs.readFileSync(this.workspacePath, 'utf8')) as unknown;
        loaded = validateWorkspace(raw);
      } catch {
        // Corrupt workspace: keep a copy for manual recovery, then try the backup.
        mainDamaged = true;
        try {
          const broken = `${this.workspacePath}.broken-${Date.now()}`;
          fs.copyFileSync(this.workspacePath, broken);
        } catch {
          // best effort only
        }
      }
      if (loaded) {
        if (loaded.demo && loaded.demoExplicit !== true) {
          // Older versions created the demo workspace automatically on first launch.
          // That data was never requested. But the backup may hold real user data
          // from before someone loaded the old demo; prefer it when present.
          const backup = this.readValidBackup();
          if (backup && !(backup.demo && backup.demoExplicit !== true)) {
            this.workspace = backup;
            this.save();
            return backup;
          }
          return this.startEmptyWorkspace();
        }
        this.workspace = loaded;
        return loaded;
      }
    }
    if (fs.existsSync(this.workspaceBackupPath)) {
      try {
        const restored = validateWorkspace(JSON.parse(fs.readFileSync(this.workspaceBackupPath, 'utf8')) as unknown);
        if (restored.demo && restored.demoExplicit !== true) {
          return this.startEmptyWorkspace();
        }
        this.workspace = restored;
        this.save();
        return restored;
      } catch {
        // The backup is also unusable; fall through to a clean workspace.
      }
    }
    const fresh = emptyWorkspace(this.now());
    this.workspace = fresh;
    this.save();
    // A damaged main file but no usable backup (or a true first run) starts empty.
    void mainDamaged;
    return fresh;
  }

  private readValidBackup(): Workspace | null {
    if (!fs.existsSync(this.workspaceBackupPath)) return null;
    try {
      return validateWorkspace(JSON.parse(fs.readFileSync(this.workspaceBackupPath, 'utf8')) as unknown);
    } catch {
      return null;
    }
  }

  private startEmptyWorkspace(): Workspace {
    // Only called when dropping an automatically generated old demo. Its copied
    // demo media is unreferenced and safe to remove; real workspaces never take
    // this path, so user attachments are never touched here.
    try {
      if (fs.existsSync(this.mediaDir)) {
        for (const entry of fs.readdirSync(this.mediaDir)) {
          fs.rmSync(path.join(this.mediaDir, entry), { recursive: true, force: true });
        }
      }
    } catch { /* best effort */ }
    const empty = emptyWorkspace(this.now());
    this.workspace = empty;
    this.save();
    return empty;
  }

  getWorkspace(): Workspace {
    return this.workspace;
  }

  save(): void {
    this.workspace.updatedAt = this.now();
    // Local WeChat sync resumes after a restart, so its state belongs in workspace.json
    // and its automatic backup. Export-file tracking stays session-only (1.2.0 safety rule).
    const localSync = !!this.workspace.wechatSync && this.workspace.wechatSync.source !== 'export-file' && this.workspace.wechatSync.dbDir !== 'session';
    const persisted = localSync ? this.workspace : { ...this.workspace, wechatSync: undefined };
    // Serialize the multi-hundred-MB workspace once and reuse the same text for
    // the atomic main file and backup. Previously JSON.stringify ran twice on
    // every auto-sync save, blocking the main process for ~0.5s extra.
    const serialized = JSON.stringify(persisted);
    this.writeJsonAtomic(this.workspacePath, persisted, serialized);
    // Keep the automatic backup fresh after every save. The main file is written
    // atomically first; a backup failure must not make a successful save look failed.
    try { this.writeJsonAtomic(this.workspaceBackupPath, persisted, serialized); } catch { /* best effort */ }
  }

  private writeJsonAtomic(file: string, value: unknown, serialized?: string): void {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      const fd = fs.openSync(tmp, 'w');
      try {
        fs.writeFileSync(fd, serialized ?? JSON.stringify(value), 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, file);
    } catch (error) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
      throw error;
    }
  }

  getPublicSettings(): SettingsPublic {
    const key = this.getApiKey();
    return {
      provider: this.settings.provider === 'ollama' ? 'ollama' : 'deepseek',
      baseUrl: this.settings.baseUrl,
      model: this.settings.model,
      ollamaBaseUrl: this.settings.ollamaBaseUrl || DEFAULT_SETTINGS.ollamaBaseUrl!,
      ollamaModel: this.settings.ollamaModel || DEFAULT_SETTINGS.ollamaModel!,
      maskBeforeSend: this.settings.maskBeforeSend,
      hasKey: !!key,
      aiReady: this.settings.provider === 'ollama' || !!key,
      keyHint: key ? '••••' + (key.length > 10 ? key.slice(-4) : '') : '',
    };
  }

  getApiKey(): string {
    if (!this.settings.apiKeyEnc) return '';
    try {
      if (this.decryptFn) return this.decryptFn(this.settings.apiKeyEnc);
      return '';
    } catch {
      return '';
    }
  }

  updateSettings(patch: {
    provider?: 'deepseek' | 'ollama';
    baseUrl: string;
    model: string;
    ollamaBaseUrl?: string;
    ollamaModel?: string;
    maskBeforeSend: boolean;
    apiKey?: string;
    clearKey?: boolean;
  }): SettingsPublic {
    const next = { ...this.settings };
    if (next.apiKeyEnc && !patch.clearKey && !patch.apiKey?.trim()
      && new URL(patch.baseUrl || DEFAULT_SETTINGS.baseUrl).origin !== new URL(next.baseUrl).origin) {
      throw new Error('更换模型服务地址时，请重新输入对应的 API Key 或先移除旧密钥。');
    }
    next.provider = patch.provider === 'ollama' ? 'ollama' : 'deepseek';
    next.baseUrl = patch.baseUrl.trim() || DEFAULT_SETTINGS.baseUrl;
    next.model = patch.model.trim() || DEFAULT_SETTINGS.model;
    next.ollamaBaseUrl = (patch.ollamaBaseUrl || '').trim() || DEFAULT_SETTINGS.ollamaBaseUrl;
    next.ollamaModel = (patch.ollamaModel || '').trim() || DEFAULT_SETTINGS.ollamaModel;
    next.maskBeforeSend = !!patch.maskBeforeSend;
    if (patch.clearKey) {
      delete next.apiKeyEnc;
    } else if (patch.apiKey && patch.apiKey.trim()) {
      const key = patch.apiKey.trim();
      if (!this.encryptFn) throw new Error('系统安全存储不可用。');
      next.apiKeyEnc = this.encryptFn(key);
    }
    this.writeJsonAtomic(this.settingsPath, next);
    this.settings = next;
    return this.getPublicSettings();
  }

  resetDemo(): Workspace {
    // Demo media lives in a separate directory. Keep imported files until save succeeds.
    const next = createDemoWorkspace({
      now: this.now(),
      mediaDir: this.mediaDir,
      demoMediaSourceDir: this.demoMediaSourceDir,
    });
    const result = this.replaceWorkspace(next);
    this.cleanMedia('demo');
    return result;
  }

  clearAll(): Workspace {
    const result = this.replaceWorkspace(emptyWorkspace(this.now()));
    this.cleanMedia();
    return result;
  }

  private cleanMedia(keep?: string): void {
    if (!fs.existsSync(this.mediaDir)) return;
    for (const entry of fs.readdirSync(this.mediaDir)) {
      if (entry === keep) continue;
      try { fs.rmSync(path.join(this.mediaDir, entry), { recursive: true, force: true }); }
      catch { /* An open attachment may be locked by another program. */ }
    }
  }

  replaceWorkspace(ws: Workspace): Workspace {
    const next = validateWorkspace(ws);
    const previous = this.workspace;
    this.workspace = next;
    try {
      this.save();
    } catch (error) {
      this.workspace = previous;
      throw error;
    }
    return this.workspace;
  }

  resolveMediaPath(mediaRef?: string): string | null {
    if (!mediaRef) return null;
    if (path.isAbsolute(mediaRef) || mediaRef.replaceAll('\\', '/').split('/').includes('..')) return null;
    const full = path.resolve(this.mediaDir, mediaRef);
    const root = path.resolve(this.mediaDir);
    if (!full.startsWith(root + path.sep)) return null;
    if (fs.existsSync(full) && !fs.realpathSync(full).startsWith(fs.realpathSync(root) + path.sep)) return null;
    return full;
  }
}
