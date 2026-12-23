export type Platform = 'wechat' | 'qq' | 'other';
export type ChatKind = 'private' | 'group';
export type MessageType =
  | 'text'
  | 'image'
  | 'voice'
  | 'video'
  | 'file'
  | 'link'
  | 'sticker'
  | 'location'
  | 'system'
  | 'other';

export type PeriodType = 'day' | 'week' | 'month' | 'year' | 'custom';
export type TaskStatus = 'todo' | 'doing' | 'done' | 'blocked';
export type Engine = 'local' | 'deepseek';

export interface Chat {
  id: string;
  platform: Platform;
  name: string;
  /** Original account/group id from a local WeChat import, used by auto-sync. */
  sourceUsername?: string;
  kind: ChatKind;
  category?: 'work' | 'personal';
  color: string;
  description?: string;
  memberCount?: number;
  members?: string[];
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  isSelf: boolean;
  timestamp: number;
  type: MessageType;
  text: string;
  mediaRef?: string;
  mediaName?: string;
  mediaMime?: string;
  durationSec?: number;
  url?: string;
  quotedText?: string;
}

export interface Task {
  id: string;
  title: string;
  detail: string;
  status: TaskStatus;
  owner?: string;
  dueAt?: number;
  dueLabel?: string;
  project?: string;
  priority: 'high' | 'medium' | 'low';
  chatId?: string;
  sourceMessageIds: string[];
  createdAt: number;
  updatedAt: number;
  origin: 'local' | 'deepseek' | 'manual';
}

export interface MemoryFact {
  id: string;
  text: string;
  kind: 'person' | 'preference' | 'event' | 'topic';
  addedAt: number;
  sourceMessageId?: string;
}

export interface ChatContext {
  chatId: string;
  coveredUntil: number;
  coveredMessageCount: number;
  /** Exact IDs already included; missing only in older saved data. */
  coveredMessageIds?: string[];
  rollingSummary: string;
  /** What the assistant knows about the user ("你") in this chat. */
  selfSummary?: string;
  facts: MemoryFact[];
  themes: string[];
  updatedAt: number | null;
  initialComplete: boolean;
  version: number;
  /** User-written corrections that future manual AI summaries must respect. */
  correctionNotes?: ChatCorrectionNote[];
}

export interface ChatCorrectionNote {
  id: string;
  text: string;
  createdAt: number;
}

export interface ProgressItem {
  id: string;
  title: string;
  detail: string;
  status: TaskStatus;
  owner?: string;
  dueAt?: number;
  dueLabel?: string;
  project?: string;
  evidenceIds: string[];
  isNew?: boolean;
}

export interface KeyPoint {
  id: string;
  title: string;
  detail: string;
  category: string;
  importance: 'high' | 'medium' | 'low';
  isNew: boolean;
  evidenceIds: string[];
}

export interface TopicWeight {
  name: string;
  weight: number;
  count: number;
  color: string;
  terms?: string[];
}

export interface TrendForecast {
  direction: 'up' | 'down' | 'stable';
  messageDelta: number;
  sentimentDelta: number;
  nextPeriodLabel: string;
  predictedMessages: number;
  forecast: string;
  drivers: string[];
  risk: 'low' | 'medium' | 'high';
}

export interface SentimentSummary {
  positive: number;
  neutral: number;
  negative: number;
  temperature: number;
  previousTemperature?: number;
  warmth: number;
  stress: number;
  toneLabel: string;
  note: string;
  daily: { date: string; value: number; volume: number }[];
}

export interface Highlight {
  title: string;
  text: string;
  messageId: string;
  senderName: string;
  timestamp: number;
  tag: string;
}

export interface Report {
  id: string;
  periodType: PeriodType;
  periodKey: string;
  scopeKey: string;
  chatIds: string[];
  chatScopeLabel: string;
  start: number;
  end: number;
  generatedAt: number;
  engine: Engine;
  model?: string;
  messageCount: number;
  deltaCount: number;
  previousReportId?: string;
  sourceMaxTs: number;
  /** Exact IDs of messages covered by this version. */
  coveredMessageIds?: string[];
  version: number;
  title: string;
  headline: string;
  overview: string;
  keyTakeaway: string;
  progress: ProgressItem[];
  keyPoints: KeyPoint[];
  newContent: string[];
  risks: string[];
  topics: TopicWeight[];
  keywords: { word: string; count: number }[];
  trend: TrendForecast;
  sentiment: SentimentSummary;
  highlights: Highlight[];
  sourceMessageIds: string[];
  contextNote: string;
}

export interface ChatDigest {
  id: string;
  chatId: string;
  createdAt: number;
  engine: Engine;
  mode: 'baseline' | 'incremental';
  fromTs: number;
  toTs: number;
  messageCount: number;
  headline: string;
  summary: string;
  /** A summary focused on the user ("你"): situation, preferences, plans and how they took part. */
  selfSummary?: string;
  keyPoints: { title: string; detail: string; isNew: boolean; evidenceIds: string[] }[];
  newTopics: string[];
  nextFocus: string[];
  sentimentLabel: string;
  temperature: number;
  evidenceIds: string[];
  /** Set when the user corrected this digest by hand. */
  editedAt?: number;
}

export interface QAEntry {
  id: string;
  question: string;
  answer: string;
  citedMessageIds: string[];
  scope: { start: number; end: number; chatIds: string[] | null; label: string };
  engine: Engine;
  createdAt: number;
  followUps: string[];
  retrievalCount: number;
}

export interface ReplyDraft {
  text: string;
  rationale: string;
}

export interface ReplyResult {
  drafts: ReplyDraft[];
  engine: Engine;
  tone: string;
  generatedAt: number;
}

export interface ExportRecord {
  id: string;
  createdAt: number;
  path: string;
  fileName: string;
  size: number;
  messageCount: number;
  mediaCount: number;
  missingCount: number;
  scopeLabel: string;
}

export interface Workspace {
  version: number;
  demo: boolean;
  /** true only when the sample dataset was loaded explicitly by the user. */
  demoExplicit?: boolean;
  selfId: string;
  selfName: string;
  chats: Chat[];
  messages: Message[];
  tasks: Task[];
  contexts: Record<string, ChatContext>;
  digests: ChatDigest[];
  reports: Report[];
  questions: QAEntry[];
  exports: ExportRecord[];
  wechatSync?: WechatSyncState;
  createdAt: number;
  updatedAt: number;
}

export interface WechatSyncState {
  enabled: boolean;
  dbDir: string;
  accountName: string;
  chatUsernames: string[];
  /** Messages at or after this instant are checked by the next poll (with overlap). */
  cursorMs: number;
  lastSyncAt?: number;
  lastError?: string;
  /** File mtime/size snapshot, so polling only decrypts shards that changed. */
  signatures?: Record<string, string>;
}

export interface WechatChatInfo {
  username: string;
  name: string;
  kind: ChatKind;
  count: number;
  start: number;
  end: number;
}

export interface WechatChatList {
  accountName: string;
  dbDir: string;
  selfUsername: string;
  chats: WechatChatInfo[];
}

export interface WechatImportRequest {
  startMs?: number;
  endMs?: number;
  chatUsernames?: string[];
}

export interface WorkspaceChangedPayload {
  workspace: Workspace;
  source: 'wechat-sync';
  added: number;
  at: number;
}

export interface SettingsPublic {
  baseUrl: string;
  model: string;
  hasKey: boolean;
  keyHint: string;
  maskBeforeSend: boolean;
}

export interface SettingsStored {
  baseUrl: string;
  model: string;
  apiKeyEnc?: string;
  maskBeforeSend: boolean;
}

export interface BootstrapData {
  workspace: Workspace;
  settings: SettingsPublic;
  dataDir: string;
  mediaDir: string;
  version: string;
  appName: string;
  hasSafeStorage: boolean;
}

export interface SummaryRequest {
  periodType: PeriodType;
  anchorDate?: string;
  customStart?: string;
  customEnd?: string;
  scopeKey: string;
  force?: boolean;
}

export interface SummaryResponse {
  report: Report;
  reused: boolean;
  addedTasks: number;
}

export interface ChatSummaryRequest {
  chatId: string;
  force?: boolean;
}

export interface ChatSummaryProgress {
  chatId: string;
  stage: 'chunk' | 'merge' | 'final';
  current: number;
  total: number;
}

export interface ChatCorrectionRequest {
  chatId: string;
  headline: string;
  summary: string;
  selfSummary: string;
  rollingSummary: string;
  keyPoints: { title: string; detail: string; isNew?: boolean; evidenceIds?: string[] }[];
  newTopics: string[];
  nextFocus: string[];
  facts: { id?: string; text: string; kind?: MemoryFact['kind'] }[];
  themes: string[];
  /** Append one new correction note; existing notes can be removed by id. */
  note?: string;
  removeNoteIds?: string[];
}

export interface ChatSummaryResponse {
  digest: ChatDigest | null;
  unchanged: boolean;
  context: ChatContext;
  addedTasks: number;
}

export interface AskRequest {
  question: string;
  start: number;
  end: number;
  chatIds: string[] | null;
  scopeLabel: string;
}

export interface ReplyRequest {
  chatId: string;
  intent: string;
  tone: string;
}

export interface ArchiveOptions {
  chatIds?: string[] | null;
  start?: number;
  end?: number;
  includeMedia?: boolean;
  includeReports?: boolean;
  scopeLabel?: string;
  defaultFileName?: string;
}

export interface ArchiveResult {
  canceled: boolean;
  record?: ExportRecord;
  addedMessages?: number;
}

export interface ImportPreview {
  token: string;
  fileName: string;
  formatLabel: string;
  platform: Platform;
  chatName: string;
  chatKind: ChatKind;
  chatCount?: number;
  messageCount: number;
  senders: { id: string; name: string; count: number }[];
  suggestedSelfId: string | null;
  suggestedSelfName?: string;
  start: number;
  end: number;
  typeCounts: Record<string, number>;
  sample: { senderName: string; timestamp: number; type: MessageType; text: string }[];
  warnings: string[];
  mediaCount: number;
  isShiyuArchive: boolean;
  sourceKind?: 'wechat-local';
  replaceableChatCount: number;
}

export interface ImportCommitRequest {
  token: string;
  selfSenderId: string;
  replaceDemo: boolean;
}

export interface ImportCommitResult {
  importedMessages: number;
  skippedDuplicates: number;
  chatId: string;
  chatName: string;
  workspace: Workspace;
}

export interface WorkspaceBackup {
  kind: 'shiyu-workspace-backup';
  version: 1;
  exportedAt: number;
  workspace: Workspace;
}

export interface ShiYuAPI {
  platform: string;
  bootstrap(): Promise<BootstrapData>;
  getWorkspace(): Promise<Workspace>;
  generateSummary(req: SummaryRequest): Promise<SummaryResponse>;
  summarizeChat(req: ChatSummaryRequest): Promise<ChatSummaryResponse>;
  sendQuestion(req: AskRequest): Promise<QAEntry>;
  suggestReplies(req: ReplyRequest): Promise<ReplyResult>;
  updateTask(req: { id: string; status: TaskStatus }): Promise<Workspace>;
  createArchive(opts: ArchiveOptions): Promise<ArchiveResult>;
  exportReport(req: { reportId: string }): Promise<{ canceled: boolean; path?: string }>;
  exportReportText(req: { reportId: string; markdown: string }): Promise<{ canceled: boolean; path?: string }>;
  revealPath(path: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  pickImportFile(source?: 'file' | 'wechat', options?: WechatImportRequest): Promise<{ canceled: boolean; preview?: ImportPreview }>;
  listWechatChats(): Promise<WechatChatList>;
  setWechatSyncEnabled(enabled: boolean): Promise<Workspace>;
  onWorkspaceChanged(callback: (payload: WorkspaceChangedPayload) => void): void;
  offWorkspaceChanged(): void;
  onChatSummaryProgress(callback: (progress: ChatSummaryProgress) => void): void;
  offChatSummaryProgress(): void;
  applyChatCorrection(req: ChatCorrectionRequest): Promise<Workspace>;
  commitImport(req: ImportCommitRequest): Promise<ImportCommitResult>;
  cancelImport(req: { token: string }): Promise<void>;
  saveSettings(req: {
    baseUrl: string;
    model: string;
    maskBeforeSend: boolean;
    apiKey?: string;
    clearKey?: boolean;
  }): Promise<{ settings: SettingsPublic; ok: boolean; message: string }>;
  testConnection(): Promise<{ ok: boolean; message: string; latencyMs?: number }>;
  resetDemo(): Promise<Workspace>;
  clearAll(): Promise<Workspace>;
  exportWorkspaceBackup(): Promise<{ canceled: boolean; path?: string }>;
  restoreWorkspaceBackup(): Promise<{ canceled: boolean; workspace?: Workspace }>;
  openDataDir(): Promise<void>;
  setWindowTheme(theme: 'light' | 'dark'): Promise<void>;
  mediaUrl(mediaRef: string): string;
  openMedia(mediaRef: string): Promise<void>;
}

declare global {
  interface Window {
    shiyu: ShiYuAPI;
  }
}
