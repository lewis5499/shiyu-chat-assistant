import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarRange,
  CheckCircle2,
  Copy,
  Info,
  LayoutDashboard,
  ListChecks,
  MessagesSquare,
  Minus,
  Moon,
  ScanSearch,
  Settings as SettingsIcon,
  ShieldCheck,
  Square,
  Sprout,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import type { BootstrapData, ImportPreview, Message, SettingsPublic, Workspace } from '../shared/types';
import type { BatchSummaryJobSnapshot } from '../shared/batchSummary';
import { AppContext, type AppContextValue, type NavOptions, type Page, type ReportPreset } from './context';
import { cx } from './components';
import MessageSearch from './modals/MessageSearch';
import Sidebar from './layout/Sidebar';
import ImportModal from './modals/ImportModal';
import WechatImportModal from './modals/WechatImportModal';
import BatchImportModal from './modals/BatchImportModal';
import BatchSummaryModal from './modals/BatchSummaryModal';
import EvidenceModal from './modals/EvidenceModal';
import Dashboard from './pages/Dashboard';
import Reports from './pages/Reports';
import Work from './pages/Work';
import Chats from './pages/Chats';
import Ask from './pages/Ask';
import Growth from './pages/Growth';
import ExportPage from './pages/Export';
import Settings from './pages/Settings';

const NAV: { page: Page; label: string; icon: typeof Archive }[] = [
  { page: 'dashboard', label: '首页', icon: LayoutDashboard },
  { page: 'reports', label: '总结', icon: CalendarRange },
  { page: 'work', label: '待办', icon: ListChecks },
  { page: 'chats', label: '聊天', icon: MessagesSquare },
  { page: 'growth', label: '成长', icon: Sprout },
  { page: 'ask', label: '提问', icon: ScanSearch },
  { page: 'export', label: '导出', icon: Archive },
];

const PAGE_LABEL: Record<Page, string> = {
  dashboard: '今天',
  reports: '周期总结',
  work: '工作进展',
  chats: '聊天记录',
  growth: '自我画像',
  ask: '向聊天提问',
  export: '导出与导入',
  settings: '设置',
};

interface ToastItem {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

function initialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem('shiyu:theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch { /* ignore */ }
  return 'light';
}

/**
 * Merge incremental WeChat messages without cloning the entire conversation
 * history. The common case appends to the end; out-of-order rows use a linear
 * two-way merge so 540k-message workspaces stay responsive during sync.
 */
function mergeMessageDelta(existing: Message[], incoming: Message[]): Message[] {
  if (!incoming.length) return existing;
  const fresh = [...incoming].sort((a, b) => a.timestamp - b.timestamp);
  if (!existing.length) return fresh;
  if (fresh[0].timestamp >= existing[existing.length - 1].timestamp) return existing.concat(fresh);
  const out: Message[] = [];
  let i = 0;
  let j = 0;
  while (i < existing.length && j < fresh.length) {
    if (existing[i].timestamp <= fresh[j].timestamp) out.push(existing[i++]);
    else out.push(fresh[j++]);
  }
  while (i < existing.length) out.push(existing[i++]);
  while (j < fresh.length) out.push(fresh[j++]);
  return out;
}

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [settings, setSettings] = useState<SettingsPublic | null>(null);
  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [page, setPage] = useState<Page>('dashboard');
  const [activeChatId, setActiveChatId] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [focusNonce, setFocusNonce] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!document.querySelector('[role="dialog"], .drawer-backdrop')) setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const [reportPreset, setReportPreset] = useState<ReportPreset | null>(null);
  const [askPrompt, setAskPrompt] = useState('');
  const [theme, setThemeState] = useState<'light' | 'dark'>(initialTheme);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [wechatPickerOpen, setWechatPickerOpen] = useState(false);
  const [batchPickerOpen, setBatchPickerOpen] = useState(false);
  const [batchSummaryOpen, setBatchSummaryOpen] = useState(false);
  const [batchSummaryJob, setBatchSummaryJob] = useState<BatchSummaryJobSnapshot | null>(null);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [importing, setImporting] = useState(false);
  const [fatal, setFatal] = useState('');
  const [loading, setLoading] = useState(true);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const toastSeq = useRef(0);
  const toastTimers = useRef<number[]>([]);
  const importingRef = useRef(false);
  const syncToastAt = useRef(0);
  const batchSummaryStatusRef = useRef('');

  const toast = useCallback((message: string, kind: 'success' | 'error' | 'info' = 'info') => {
    const id = ++toastSeq.current;
    setToasts((items) => [...items.slice(-3), { id, kind, message }]);
    const timer = window.setTimeout(() => {
      setToasts((items) => items.filter((t) => t.id !== id));
      toastTimers.current = toastTimers.current.filter((item) => item !== timer);
    }, kind === 'error' ? 7000 : 4200);
    toastTimers.current.push(timer);
  }, []);

  useEffect(() => () => { toastTimers.current.forEach((t) => window.clearTimeout(t)); }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.platform = window.shiyu.platform;
    try { localStorage.setItem('shiyu:theme', theme); } catch { /* ignore */ }
    void window.shiyu.setWindowTheme(theme).catch(() => { /* main window may be closing */ });
  }, [theme]);

  useEffect(() => {
    let alive = true;
    const sync = (state: { maximized: boolean; fullscreen: boolean; minimized?: boolean }) => {
      if (alive && !state.minimized) setWindowMaximized(state.maximized || state.fullscreen);
    };
    const stop = window.shiyu.onWindowState(sync);
    void window.shiyu.getWindowState().then(sync).catch(() => {});
    return () => { alive = false; stop(); };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.windowMaximized = windowMaximized ? 'true' : 'false';
  }, [windowMaximized]);

  async function toggleMaximized() {
    try { await window.shiyu.toggleMaximizeWindow(); }
    catch { toast('切换窗口大小失败，请重试。', 'error'); }
  }

  useEffect(() => {
    window.shiyu.onWorkspaceChanged((payload) => {
      let syncDir = payload.delta?.sync?.dbDir || '';
      if (payload.delta) {
        const delta = payload.delta;
        setWorkspace((prev) => prev ? {
          ...prev,
          messages: mergeMessageDelta(prev.messages, delta.messages),
          ...(delta.sync ? { wechatSync: delta.sync } : {}),
          updatedAt: delta.updatedAt,
        } : prev);
      } else if (payload.workspace) {
        const full = payload.workspace;
        syncDir = full.wechatSync?.dbDir || '';
        setWorkspace(full);
        setActiveChatId((prev) => prev && full.chats.some((chat) => chat.id === prev) ? prev : full.chats[0]?.id || '');
      }
      if (payload.added > 0) {
        const now = Date.now();
        if (now - syncToastAt.current > 8000) {
          syncToastAt.current = now;
          const source = syncDir === 'session' ? '导出文件' : '本机微信';
          toast(`已自动同步 ${payload.added} 条${source}新消息。`, 'success');
        }
      }
    });
    return () => window.shiyu.offWorkspaceChanged();
  }, [toast]);

  const loadBootstrap = useCallback(async () => {
    try {
      setFatal('');
      const data = await window.shiyu.bootstrap();
      setBoot(data);
      setWorkspace(data.workspace);
      setSettings(data.settings);
      setActiveChatId((prev) => prev && data.workspace.chats.some((c) => c.id === prev) ? prev : data.workspace.chats[0]?.id || '');
    } catch (error) {
      setFatal((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const refresh = useCallback(async (): Promise<Workspace> => {
    const ws = await window.shiyu.getWorkspace();
    setWorkspace(ws);
    setActiveChatId((prev) => prev && ws.chats.some((c) => c.id === prev) ? prev : ws.chats[0]?.id || '');
    return ws;
  }, []);

  useEffect(() => {
    const onProgress = (job: BatchSummaryJobSnapshot) => {
      setBatchSummaryJob(job);
      if (job.status !== 'running' && batchSummaryStatusRef.current === 'running') void refresh().catch(() => {});
      batchSummaryStatusRef.current = job.status;
    };
    window.shiyu.onBatchSummaryProgress(onProgress);
    void window.shiyu.getBatchSummaryJob().then((job) => {
      if (!job) return;
      batchSummaryStatusRef.current = job.status;
      setBatchSummaryJob(job);
    }).catch(() => {});
    return () => window.shiyu.offBatchSummaryProgress();
  }, [refresh]);

  const refreshSettings = useCallback(async (): Promise<void> => {
    const data = await window.shiyu.bootstrap();
    setBoot(data);
    setSettings(data.settings);
  }, []);

  const navigate = useCallback((next: Page, options: NavOptions = {}) => {
    if (options.focusMessageId) setFocusNonce(n => n + 1);
    if (options.chatId) {
      setActiveChatId(options.chatId);
      setFocusMessageId(options.focusMessageId ?? null);
    } else if (next === 'chats' && options.chatId === undefined) {
      setFocusMessageId(null);
    }
    if (options.reportPreset) setReportPreset({ ...options.reportPreset, nonce: Date.now() });
    if (options.askPrompt !== undefined) setAskPrompt(options.askPrompt);
    setPage(next);
  }, []);

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [page, activeChatId, reportPreset?.nonce]);

  const runImport = useCallback(async (source: 'file' | 'wechat') => {
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    try {
      const res = await window.shiyu.pickImportFile(source);
      if (!res.canceled && res.preview) {
        if (res.preview.messageCount === 0) {
          const warning = res.preview.warnings[0] || (source === 'wechat' ? '没有读取到可显示的微信消息。' : '没有从文件中读取到消息。请检查导出格式后重试。');
          toast(warning, 'error');
          await window.shiyu.cancelImport({ token: res.preview.token });
          return;
        }
        setImportPreview(res.preview);
      }
    } catch (error) {
      const message = (error as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      toast(source === 'wechat' ? `批量导入没有成功：${message}` : `导入没有成功：${message}`, 'error');
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  }, [toast]);
  const openImport = useCallback(() => { void runImport('file'); }, [runImport]);
  const openWechatImport = useCallback(() => {
    if (importingRef.current) return;
    setWechatPickerOpen(true);
  }, []);
  const openBatchImport = useCallback(() => {
    if (importingRef.current) return;
    setBatchPickerOpen(true);
  }, []);
  const openBatchSummary = useCallback(() => setBatchSummaryOpen(true), []);

  const ctxValue: AppContextValue | null = useMemo(() => {
    if (!workspace || !settings || !boot) return null;
    return {
      workspace,
      settings,
      dataDir: boot.dataDir,
      version: boot.version,
      hasSafeStorage: boot.hasSafeStorage,
      currentPage: page,
      activeChatId,
      focusMessageId,
      reportPreset,
      askPrompt,
      refresh,
      refreshSettings,
      updatePortraits: (chatPortraits) => setWorkspace(ws => ws && ({ ...ws, chatPortraits })),
      navigate,
      setActiveChatId,
      setReportPreset,
      toast,
      openEvidence: setEvidenceId,
      openImport,
      openWechatImport,
      openBatchImport,
      openBatchSummary,
      batchJob: batchSummaryJob,
      importing,
      theme,
      setTheme: setThemeState,
    };
  }, [workspace, settings, boot, page, activeChatId, focusMessageId, reportPreset, askPrompt, refresh, refreshSettings, navigate, toast, openImport, openWechatImport, openBatchImport, openBatchSummary, batchSummaryJob, importing, theme]);

  if (loading) {
    return (
      <div className="splash-screen">
        <div className="splash-mark"><span>拾</span></div>
        <h1>拾语</h1>
        <p>正在打开拾语…</p>
        <span className="spinner large" />
      </div>
    );
  }
  if (fatal || !ctxValue) {
    return (
      <div className="splash-screen error-screen">
        <div className="splash-mark error"><AlertTriangle size={28} /></div>
        <h1>工作台没有成功打开</h1>
        <p>{fatal || '程序没有成功启动，请重新打开。'}</p>
        <button className="btn primary" onClick={() => { setLoading(true); void loadBootstrap(); }}>重新加载</button>
      </div>
    );
  }

  const { workspace: ws } = ctxValue;
  const currentChat = ws.chats.find((c) => c.id === activeChatId);
  const contextTitle = page === 'chats' && currentChat ? `会话 / ${currentChat.name}` : PAGE_LABEL[page];

  return (
    <AppContext.Provider value={ctxValue}>
      <div className="app-frame">
        <header
          className="titlebar"
          onDoubleClick={(event) => {
            if (!(event.target as HTMLElement).closest('button, .traffic-lights, .titlebar-actions')) void toggleMaximized();
          }}
        >
          <div className="traffic-lights" role="group" aria-label="窗口控制">
            <button type="button" className="traffic-light close" aria-label="关闭窗口" title="关闭" onClick={() => { void window.shiyu.closeWindow(); }}>
              <X size={8} strokeWidth={3} />
            </button>
            <button type="button" className="traffic-light minimize" aria-label="最小化" title="最小化" onClick={() => { void window.shiyu.minimizeWindow(); }}>
              <Minus size={8} strokeWidth={3} />
            </button>
            <button type="button" className="traffic-light maximize" aria-label={windowMaximized ? '还原窗口' : '最大化'} title={windowMaximized ? '还原窗口' : '最大化'} onClick={() => { void toggleMaximized(); }}>
              {windowMaximized ? <Copy size={7.5} strokeWidth={2.6} /> : <Square size={7.5} strokeWidth={2.6} />}
            </button>
          </div>
          <div className="brand">
            <span className="brand-mark"><span>拾</span></span>
            <span className="brand-name">拾语</span>
            <span className="brand-sub">ShiYu</span>
          </div>
          <div className="titlebar-actions">
            <button className="sy-search-open" onClick={() => setSearchOpen(true)} title="搜索聊天记录 (Ctrl+K)"><ScanSearch size={14}/>搜索消息<kbd>Ctrl K</kbd></button>
            <span className="local-status"><span className="status-dot" /> 数据保存在本机</span>
            <button
              type="button"
              className="titlebar-icon-btn"
              title={theme === 'light' ? '切换到深色界面' : '切换到浅色界面'}
              onClick={() => setThemeState((t) => (t === 'light' ? 'dark' : 'light'))}
            >
              {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
            </button>
          </div>
        </header>

        <div className="app-body">
          <nav className="rail" aria-label="主导航">
            <div className="rail-top">
              {NAV.map((item) => {
                const Icon = item.icon;
                const active = page === item.page;
                return (
                  <button
                    type="button"
                    key={item.page}
                    className={cx('rail-btn', active && 'active')}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => navigate(item.page as Page)}
                  >
                    <Icon size={20} strokeWidth={1.9} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="rail-bottom">
              <button
                type="button"
                className={cx('rail-btn', page === 'settings' && 'active')}
                aria-current={page === 'settings' ? 'page' : undefined}
                onClick={() => navigate('settings')}
              >
                <SettingsIcon size={20} strokeWidth={1.9} />
                <span>设置</span>
              </button>
            </div>
          </nav>

          <Sidebar />

          <main className="workspace">
            <div className="main-scroll" ref={mainScrollRef}>
              {page === 'dashboard' && <Dashboard />}
              {page === 'reports' && <Reports />}
              {page === 'work' && <Work />}
              {page === 'chats' && <Chats key={focusNonce} />}
              {page === 'growth' && <Growth />}
              {page === 'ask' && <Ask />}
              {page === 'export' && <ExportPage />}
              {page === 'settings' && <Settings />}
            </div>
          </main>
        </div>
      </div>

      {searchOpen && <MessageSearch close={() => setSearchOpen(false)}/>}
      <EvidenceModal messageId={evidenceId} onClose={() => setEvidenceId(null)} />
      <ImportModal
        preview={importPreview}
        onClose={() => setImportPreview(null)}
        onImported={(chatId) => {
          setImportPreview(null);
          if (chatId) navigate('chats', { chatId });
          else navigate('dashboard');
        }}
      />
      <WechatImportModal
        open={wechatPickerOpen}
        onClose={() => setWechatPickerOpen(false)}
        onPreview={(preview) => {
          setWechatPickerOpen(false);
          setImportPreview(preview);
        }}
      />
      <BatchImportModal
        open={batchPickerOpen}
        onClose={() => setBatchPickerOpen(false)}
        onPreview={(preview) => {
          setBatchPickerOpen(false);
          setImportPreview(preview);
        }}
      />

      <BatchSummaryModal
        open={batchSummaryOpen}
        onClose={() => setBatchSummaryOpen(false)}
        job={batchSummaryJob}
        onJob={setBatchSummaryJob}
      />

      <div className="toast-host" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx('toast', `toast-${t.kind}`)}>
            {t.kind === 'success' ? <CheckCircle2 size={15} /> : t.kind === 'error' ? <XCircle size={15} /> : <Info size={15} />}
            <span>{t.message}</span>
            <button type="button" onClick={() => setToasts((items) => items.filter((x) => x.id !== t.id))} aria-label="关闭提示"><X size={13} /></button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}
