import { createContext, useContext } from 'react';
import type { PeriodType, SettingsPublic, Workspace } from '../shared/types';
import type { BatchSummaryJobSnapshot } from '../shared/batchSummary';

export type Page = 'dashboard' | 'reports' | 'work' | 'chats' | 'growth' | 'ask' | 'export' | 'settings';

export interface ReportPreset {
  periodType: PeriodType;
  anchorDate?: string;
  customStart?: string;
  customEnd?: string;
  scopeKey?: string;
  nonce?: number;
}

export interface NavOptions {
  chatId?: string;
  focusMessageId?: string;
  reportPreset?: ReportPreset;
  askPrompt?: string;
}

export interface AppContextValue {
  workspace: Workspace;
  settings: SettingsPublic;
  dataDir: string;
  version: string;
  hasSafeStorage: boolean;
  currentPage: Page;
  activeChatId: string;
  focusMessageId: string | null;
  reportPreset: ReportPreset | null;
  askPrompt: string;
  refresh: () => Promise<Workspace>;
  updatePortraits?: (portraits: NonNullable<Workspace['chatPortraits']>) => void;
  refreshSettings: () => Promise<void>;
  navigate: (page: Page, options?: NavOptions) => void;
  setActiveChatId: (id: string) => void;
  setReportPreset: (preset: ReportPreset | null) => void;
  toast: (message: string, kind?: 'success' | 'error' | 'info') => void;
  openEvidence: (messageId: string) => void;
  openImport: () => void;
  /** Direct local WeChat database flow (Windows/macOS). */
  openWechatImport: () => void;
  /** Batch export-file import flow (1.1). */
  openBatchImport: () => void;
  openBatchSummary: () => void;
  batchJob: BatchSummaryJobSnapshot | null;
  importing: boolean;
  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppContext is not ready');
  return value;
}
