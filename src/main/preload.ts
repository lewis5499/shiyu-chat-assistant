import { contextBridge, ipcRenderer } from 'electron';
import type { ShiYuAPI } from '../shared/types';

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

let workspaceChangedListener: ((event: unknown, payload: any) => void) | null = null;
let chatSummaryProgressListener: ((event: unknown, payload: any) => void) | null = null;
let batchSummaryProgressListener: ((event: unknown, payload: any) => void) | null = null;

const api: ShiYuAPI = {
  platform: process.platform,
  bootstrap: () => invoke('app:bootstrap'),
  getWorkspace: () => invoke('workspace:get'),
  generateSummary: (req) => invoke('summary:generate', req),
  changePortrait: (req) => invoke('chat:portrait', req),
  generatePersonDeepProfile: (req) => invoke('chat:portrait-deep', req),
  generatePersonPersonality: (req) => invoke('chat:portrait-personality', req),
  summarizeChat: (req) => invoke('chat:summarize', req),
  correctChatSummary: (req) => invoke('chat:correct-summary', req),
  generateChatMemoryMap: (req) => invoke('chat:generate-memory-map', req),
  expandChatMemoryMapNode: (req) => invoke('chat:expand-memory-map-node', req),
  generateSelfPortrait: () => invoke('growth:generate-portrait'),
  startBatchSummary: (req) => invoke('batch:summary-start', req),
  getBatchSummaryJob: () => invoke('batch:summary-get'),
  cancelBatchSummary: () => invoke('batch:summary-cancel'),
  removeQuestion: (id) => invoke('ask:remove', id),
  sendQuestion: (req) => invoke('ask:send', req),
  suggestReplies: (req) => invoke('reply:suggest', req),
  saveTask: (req) => invoke('task:save', req),
  removeTask: (req) => invoke('task:remove', req),
  updateTask: (req) => invoke('task:update', req),
  createArchive: (opts) => invoke('archive:create', opts),
  exportReport: (req) => invoke('report:export', req),
  exportReportText: (req) => invoke('report:exportText', req),
  revealPath: (p) => invoke('path:reveal', p),
  openExternal: (url) => invoke('shell:openExternal', url),
  pickImportFile: (source, options) => invoke('import:pick', source, options),
  refreshExports: () => invoke('exports:refresh'),
  listWechatChats: () => invoke('wechat:list-chats'),
  listImportFiles: () => invoke('import:list-files'),
  setWechatSyncEnabled: (enabled) => invoke('wechat:set-sync', enabled),
  onWorkspaceChanged: (callback) => {
    if (workspaceChangedListener) ipcRenderer.removeListener('workspace:changed', workspaceChangedListener as any);
    workspaceChangedListener = (_event, payload) => callback(payload);
    ipcRenderer.on('workspace:changed', workspaceChangedListener as any);
  },
  offWorkspaceChanged: () => {
    if (workspaceChangedListener) {
      ipcRenderer.removeListener('workspace:changed', workspaceChangedListener as any);
      workspaceChangedListener = null;
    }
  },
  onChatSummaryProgress: (callback) => {
    if (chatSummaryProgressListener) ipcRenderer.removeListener('chat:summary-progress', chatSummaryProgressListener as any);
    chatSummaryProgressListener = (_event, payload) => callback(payload);
    ipcRenderer.on('chat:summary-progress', chatSummaryProgressListener as any);
  },
  offChatSummaryProgress: () => {
    if (chatSummaryProgressListener) {
      ipcRenderer.removeListener('chat:summary-progress', chatSummaryProgressListener as any);
      chatSummaryProgressListener = null;
    }
  },
  onBatchSummaryProgress: (callback) => {
    if (batchSummaryProgressListener) ipcRenderer.removeListener('batch:summary-progress', batchSummaryProgressListener as any);
    batchSummaryProgressListener = (_event, payload) => callback(payload);
    ipcRenderer.on('batch:summary-progress', batchSummaryProgressListener as any);
  },
  offBatchSummaryProgress: () => {
    if (batchSummaryProgressListener) {
      ipcRenderer.removeListener('batch:summary-progress', batchSummaryProgressListener as any);
      batchSummaryProgressListener = null;
    }
  },
  commitImport: (req) => invoke('import:commit', req),
  cancelImport: (req) => invoke('import:cancel', req),
  saveSettings: (req) => invoke('settings:save', req),
  testConnection: () => invoke('settings:test'),
  listOllamaModels: (baseUrl) => invoke('ollama:list-models', { baseUrl }),
  resetDemo: () => invoke('workspace:reset-demo'),
  clearAll: () => invoke('workspace:clear'),
  exportWorkspaceBackup: () => invoke('workspace:backup'),
  restoreWorkspaceBackup: () => invoke('workspace:restore-backup'),
  openDataDir: () => invoke('workspace:open-dir'),
  setWindowTheme: (theme) => invoke('window:set-theme', theme),
  minimizeWindow: () => invoke('window:minimize'),
  toggleMaximizeWindow: () => invoke('window:toggle-maximize'),
  closeWindow: () => invoke('window:close'),
  getWindowState: () => invoke('window:state'),
  onWindowState: (listener) => {
    const handle = (_: Electron.IpcRendererEvent, state: Parameters<typeof listener>[0]) => listener(state);
    ipcRenderer.on('window:state-changed', handle);
    return () => { ipcRenderer.removeListener('window:state-changed', handle); };
  },
  mediaUrl: (mediaRef: string) => `shiyu-media://local/${mediaRef.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`,
  openMedia: (mediaRef: string) => invoke('media:open', mediaRef),
};

contextBridge.exposeInMainWorld('shiyu', api);
