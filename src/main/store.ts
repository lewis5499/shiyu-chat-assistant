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
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  maskBeforeSend: true,
};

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

/** Validate data arriving from disk or a workspace backup before the UI depends on it. */
export function validateWorkspace(raw: unknown): Workspace {
  if (!isRecord(raw)) invalidWorkspace('最外层不是对象');
  if (!Array.isArray(raw.chats) || !Array.isArray(raw.messages)) invalidWorkspace('缺少聊天或消息列表');
  if (!raw.chats.every((c: unknown) => isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string')) invalidWorkspace('聊天列表中有无效项目');
  if (!raw.messages.every((m: unknown) => isRecord(m)
    && typeof m.id === 'string' && typeof m.chatId === 'string'
    && typeof m.senderName === 'string' && typeof m.type === 'string'
    && typeof m.text === 'string' && typeof m.timestamp === 'number' && Number.isFinite(m.timestamp))) invalidWorkspace('消息列表中有无效项目');
  for (const key of ['tasks', 'reports', 'digests', 'questions', 'exports'] as const) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) invalidWorkspace(`${key} 不是列表`);
  }
  if (raw.contexts !== undefined && !isRecord(raw.contexts)) invalidWorkspace('聊天上下文格式无效');
  if (raw.selfName !== undefined && typeof raw.selfName !== 'string') invalidWorkspace('用户名称格式无效');
  if (raw.selfId !== undefined && typeof raw.selfId !== 'string') invalidWorkspace('用户标识格式无效');
  if (Array.isArray(raw.tasks)) {
    if (!raw.tasks.every((t: unknown) => isRecord(t) && typeof t.id === 'string' && typeof t.title === 'string' && typeof t.status === 'string')) invalidWorkspace('待办事项中有无效项目');
  }
  if (Array.isArray(raw.reports)) {
    if (!raw.reports.every((r: unknown) => isRecord(r)
      && typeof r.id === 'string' && typeof r.title === 'string' && typeof r.headline === 'string'
      && Array.isArray(r.progress) && Array.isArray(r.keyPoints) && Array.isArray(r.topics)
      && Array.isArray(r.keywords) && Array.isArray(r.highlights) && Array.isArray(r.newContent)
      && Array.isArray(r.risks) && isRecord(r.trend) && isRecord(r.sentiment)
      && Array.isArray(r.sentiment.daily) && Array.isArray(r.sourceMessageIds))) invalidWorkspace('总结报告中有无效项目');
  }
  if (Array.isArray(raw.digests)) {
    if (!raw.digests.every((d: unknown) => isRecord(d)
      && typeof d.id === 'string' && typeof d.chatId === 'string'
      && Array.isArray(d.keyPoints) && Array.isArray(d.newTopics)
      && Array.isArray(d.nextFocus) && Array.isArray(d.evidenceIds))) invalidWorkspace('聊天总结中有无效项目');
  }
  if (raw.contexts !== undefined) {
    for (const context of Object.values(raw.contexts as Record<string, any>)) {
      if (!isRecord(context) || !Array.isArray(context.facts) || !Array.isArray(context.themes)) invalidWorkspace('聊天上下文中有无效项目');
    }
  }
  if (Array.isArray(raw.questions)) {
    if (!raw.questions.every((q: unknown) => isRecord(q)
      && typeof q.id === 'string' && typeof q.question === 'string' && typeof q.answer === 'string'
      && Array.isArray(q.citedMessageIds) && Array.isArray(q.followUps) && isRecord(q.scope))) invalidWorkspace('提问记录中有无效项目');
  }
  if (Array.isArray(raw.exports)) {
    if (!raw.exports.every((e: unknown) => isRecord(e) && typeof e.fileName === 'string' && typeof e.path === 'string')) invalidWorkspace('导出记录中有无效项目');
  }
  return normalizeWorkspace(raw as unknown as Workspace);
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
      if (fs.existsSync(this.mediaDir)) {
        for (const name of previous) {
          try { fs.rmSync(path.join(this.dataDir, name), { recursive: true, force: true }); } catch { /* best effort */ }
        }
      }
    } catch {
      // Directory recovery is best effort; normal data loading still runs below.
    }
  }

  private readSettings(): SettingsStored {
    if (!fs.existsSync(this.settingsPath)) return { ...DEFAULT_SETTINGS };
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) as Partial<SettingsStored>;
      return {
        baseUrl: raw.baseUrl || DEFAULT_SETTINGS.baseUrl,
        model: raw.model || DEFAULT_SETTINGS.model,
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
      try {
        const raw = JSON.parse(fs.readFileSync(this.workspacePath, 'utf8')) as unknown;
        const workspace = validateWorkspace(raw);
        this.workspace = workspace;
        return workspace;
      } catch {
        // Corrupt workspace: keep a copy for manual recovery, then recreate the demo.
        mainDamaged = true;
        try {
          const broken = `${this.workspacePath}.broken-${Date.now()}`;
          fs.copyFileSync(this.workspacePath, broken);
        } catch {
          // best effort only
        }
      }
    }
    if (mainDamaged && fs.existsSync(this.workspaceBackupPath)) {
      try {
        const restored = validateWorkspace(JSON.parse(fs.readFileSync(this.workspaceBackupPath, 'utf8')) as unknown);
        this.workspace = restored;
        this.save();
        return restored;
      } catch {
        // The backup is also unusable; fall through to the demo workspace.
      }
    }
    const fresh = createDemoWorkspace({
      now: this.now(),
      mediaDir: this.mediaDir,
      demoMediaSourceDir: this.demoMediaSourceDir,
    });
    this.workspace = fresh;
    this.save();
    return fresh;
  }

  getWorkspace(): Workspace {
    return this.workspace;
  }

  save(): void {
    this.workspace.updatedAt = this.now();
    this.writeJsonAtomic(this.workspacePath, this.workspace);
  }

  private writeJsonAtomic(file: string, value: unknown): void {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      const fd = fs.openSync(tmp, 'w');
      try {
        fs.writeFileSync(fd, JSON.stringify(value), 'utf8');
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

  private persistSettings(): void {
    this.writeJsonAtomic(this.settingsPath, this.settings);
  }

  getPublicSettings(): SettingsPublic {
    const key = this.getApiKey();
    return {
      baseUrl: this.settings.baseUrl,
      model: this.settings.model,
      maskBeforeSend: this.settings.maskBeforeSend,
      hasKey: !!key,
      keyHint: key ? `${key.slice(0, 3)}••••${key.slice(-4)}` : '',
    };
  }

  getApiKey(): string {
    if (!this.settings.apiKeyEnc) return '';
    try {
      if (this.decryptFn) return this.decryptFn(this.settings.apiKeyEnc);
      return Buffer.from(this.settings.apiKeyEnc, 'base64').toString('utf8');
    } catch {
      return '';
    }
  }

  updateSettings(patch: {
    baseUrl: string;
    model: string;
    maskBeforeSend: boolean;
    apiKey?: string;
    clearKey?: boolean;
  }): SettingsPublic {
    this.settings.baseUrl = patch.baseUrl.trim() || DEFAULT_SETTINGS.baseUrl;
    this.settings.model = patch.model.trim() || DEFAULT_SETTINGS.model;
    this.settings.maskBeforeSend = !!patch.maskBeforeSend;
    if (patch.clearKey) {
      delete this.settings.apiKeyEnc;
    } else if (patch.apiKey && patch.apiKey.trim()) {
      const key = patch.apiKey.trim();
      this.settings.apiKeyEnc = this.encryptFn
        ? this.encryptFn(key)
        : Buffer.from(key, 'utf8').toString('base64');
    }
    this.persistSettings();
    return this.getPublicSettings();
  }

  resetDemo(): Workspace {
    try {
      if (fs.existsSync(this.mediaDir)) {
        for (const entry of fs.readdirSync(this.mediaDir)) {
          fs.rmSync(path.join(this.mediaDir, entry), { recursive: true, force: true });
        }
      }
    } catch {
      // Demo recreation below still writes fresh media.
    }
    this.workspace = createDemoWorkspace({
      now: this.now(),
      mediaDir: this.mediaDir,
      demoMediaSourceDir: this.demoMediaSourceDir,
    });
    this.save();
    return this.workspace;
  }

  clearAll(): Workspace {
    this.workspace = emptyWorkspace(this.now());
    // Remove copied media, but never touch anything outside the media directory.
    try {
      if (fs.existsSync(this.mediaDir)) {
        for (const entry of fs.readdirSync(this.mediaDir)) {
          fs.rmSync(path.join(this.mediaDir, entry), { recursive: true, force: true });
        }
      }
    } catch {
      // If cleanup fails, metadata is still cleared.
    }
    this.save();
    return this.workspace;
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
    const normalized = path.normalize(mediaRef).replace(/^(\.\.(?:[\\/]|$))+/, '');
    const full = path.resolve(this.mediaDir, normalized);
    const root = path.resolve(this.mediaDir);
    if (full !== root && !full.startsWith(root + path.sep)) return null;
    return full;
  }
}
