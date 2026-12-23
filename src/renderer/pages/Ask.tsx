import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  CalendarDays,
  CircleHelp,
  Clock3,
  Database,
  FileSearch,
  Info,
  MessageSquareText,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import { useApp } from '../context';
import { DateField, SelectMenu } from '../controls';
import {
  EmptyState,
  EngineBadge,
  EvidenceChip,
  PlatformBadge,
  RichAnswer,
  cx,
  useChatMap,
} from '../components';
import {
  formatDateTime,
  resolvePeriod,
  resolveScope,
  scopeOptions,
  toDateKey,
} from '../../shared/periods';
import type { QAEntry } from '../../shared/types';

const SUGGESTED = [
  '这个月客户反馈里有哪些值得跟进的事？',
  '本周有哪些还没完成的承诺？',
  '最近和许妍说话的语气有什么变化？',
  '这个月和上个月讨论的重点有什么不同？',
];

type QuickRange = 'today' | 'week' | 'month' | 'year' | 'custom';

export default function Ask() {
  const app = useApp();
  const { workspace, settings, refresh, toast, openEvidence, askPrompt, navigate } = app;
  const todayKey = toDateKey(Date.now());
  const initialMonth = resolvePeriod('month', { anchorDate: todayKey });
  const [question, setQuestion] = useState('');
  const [startKey, setStartKey] = useState(toDateKey(initialMonth.start));
  const [endKey, setEndKey] = useState(toDateKey(initialMonth.end - 1));
  const [quick, setQuick] = useState<QuickRange>('month');
  const [scopeKey, setScopeKey] = useState('all');
  const [loading, setLoading] = useState(false);
  const [lastError, setLastError] = useState('');
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const previousThreadLength = useRef(workspace.questions.length);
  const chatMap = useChatMap();

  const scopes = useMemo(() => scopeOptions(workspace.chats), [workspace.chats]);
  useEffect(() => {
    if (!scopes.some((s) => s.key === scopeKey)) setScopeKey('all');
  }, [scopes, scopeKey]);
  useEffect(() => {
    if (askPrompt) {
      setQuestion(askPrompt);
      inputRef.current?.focus();
    }
  }, [askPrompt]);

  const period = useMemo(() => resolvePeriod('custom', { customStart: startKey, customEnd: endKey }), [startKey, endKey]);
  const activeScope = resolveScope(scopeKey, workspace.chats);
  const chatIds = activeScope.chatIds === null ? workspace.chats.map((c) => c.id) : activeScope.chatIds;
  const scopedMessages = useMemo(
    () => workspace.messages.filter((m) => chatIds.includes(m.chatId) && m.timestamp >= period.start && m.timestamp < period.end && m.type !== 'system'),
    [workspace.messages, period.start, period.end, chatIds.join('|')],
  );
  const activeChats = new Set(scopedMessages.map((m) => m.chatId)).size;
  const thread = workspace.questions.slice(-12);
  const requiresReload = thread.length > 0;

  useEffect(() => {
    if (workspace.questions.length > previousThreadLength.current && !loading) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    previousThreadLength.current = workspace.questions.length;
  }, [workspace.questions.length, loading]);

  function chooseQuick(next: QuickRange) {
    setQuick(next);
    if (next === 'custom') return;
    const p = resolvePeriod(next === 'today' ? 'day' : next, { anchorDate: todayKey });
    setStartKey(toDateKey(p.start));
    setEndKey(toDateKey(p.end - 1));
  }

  async function send() {
    const q = question.trim();
    if (!q || loading) {
      if (!q) inputRef.current?.focus();
      return;
    }
    setLoading(true);
    setLastError('');
    const scopeLabel = `${activeScope.label} · ${formatDateRange(startKey, endKey)}`;
    try {
      await window.shiyu.sendQuestion({
        question: q,
        start: period.start,
        end: period.end,
        chatIds: activeScope.chatIds,
        scopeLabel,
      });
      await refresh();
      setQuestion('');
    } catch (error) {
      const message = (error as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      setLastError(message);
      toast(`提问没有成功：${message}`, 'error');
    } finally {
      setLoading(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>向聊天提问</h1>
        </div>
        <div className="page-actions">
          <div className="capability-pill">
            {settings.aiReady ? <><Sparkles size={13} /> {settings.provider === 'ollama' ? '已配置本机 Ollama' : '已配置 DeepSeek'}</> : <><Search size={13} /> 只在本机查找</>}
          </div>
        </div>
      </div>

      <div className="page-body">
        <div className="ask-layout">
          <section className="card ask-chat-card">
            <div className="ask-thread">
              {!requiresReload && (
                <div className="ask-welcome">
                  <div className="ask-welcome-mark"><Search size={22} /></div>
                  <h2>今天想从聊天里找点什么？</h2>
                  <div className="prompt-grid">
                    {SUGGESTED.map((p, i) => (
                      <button key={i} className="prompt-card" onClick={() => { setQuestion(p); inputRef.current?.focus(); }}>
                        <strong>{p}</strong>
                        <ArrowRight size={14} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {thread.map((qa) => (
                <QAItem key={qa.id} qa={qa} chatMap={chatMap} onCite={openEvidence} onFollowUp={(q) => { setQuestion(q); inputRef.current?.focus(); }} />
              ))}
              {loading && (
                <div className="qa-loading">
                  <span className="bot-avatar"><Bot size={16} /></span>
                  <div>
              <strong>{settings.aiReady ? 'AI 正在阅读相关消息…' : '正在查找相关聊天记录…'}</strong>
                    <span>在 {scopedMessages.length} 条消息中查找和问题有关的内容</span>
                  </div>
                  <span className="typing-dots"><i /><i /><i /></span>
                </div>
              )}
              {lastError && (
                <div className="inline-alert error compact">
                  <Info size={15} /><div><strong>没有生成回答</strong><span>{lastError}</span></div>
                  <button className="text-btn" onClick={send}>重试</button>
                </div>
              )}
              <div ref={endRef} />
            </div>

            <div className="ask-composer">
              <div className="composer-box">
                <textarea
                  ref={inputRef}
                  rows={2}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder="可以这样问：客户反馈里有哪些值得跟进的事？"
                />
                <div className="composer-footer">
                  <div className="composer-scope">
                    <span><Database size={12} /> {activeScope.label}</span>
                    <i />
                    <span><CalendarDays size={12} /> {formatDateRange(startKey, endKey)}</span>
                    <i />
                    <span>{scopedMessages.length} 条消息</span>
                  </div>
                  <button className="btn primary send-btn" onClick={send} disabled={loading || !question.trim()}>
                    {loading ? <span className="spinner" /> : <Send size={14} />}
                    {loading ? '正在查找…' : '提问'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          <aside className="ask-side">
            <div className="card inspector-card scope-card">
              <h3>查找范围</h3>
              <div className="quick-range-row">
                {([['today', '今日'], ['week', '本周'], ['month', '本月'], ['year', '今年']] as [QuickRange, string][]).map(([key, label]) => (
                  <button key={key} className={cx('quick-chip', quick === key && 'active')} onClick={() => chooseQuick(key)}>{label}</button>
                ))}
              </div>
              <div className="scope-date-grid">
                <div className="field compact"><span>开始日期</span><DateField value={startKey} max={endKey} ariaLabel="开始日期" onChange={(next) => { setStartKey(next); setQuick('custom'); }} /></div>
                <div className="field compact"><span>结束日期</span><DateField value={endKey} min={startKey} ariaLabel="结束日期" onChange={(next) => { setEndKey(next); setQuick('custom'); }} /></div>
              </div>
              <label className="field compact">
                <span>聊天对象</span>
                <SelectMenu value={scopeKey} options={scopes.map((s) => ({ value: s.key, label: s.label }))} ariaLabel="聊天对象" onChange={setScopeKey} />
              </label>
              <div className="scope-coverage">
                <div><span>范围内的消息</span><strong>{scopedMessages.length} 条</strong></div>
                <div className="coverage-mini-bars"><i style={{ width: `${Math.min(100, scopedMessages.length * 2)}%` }} /></div>
                <small>来自 {activeChats} 个聊天</small>
              </div>
              <div className="scope-mode">
                {settings.aiReady ? <><Sparkles size={13} /><span>{settings.provider === 'ollama' ? '由本机 Ollama 回答' : '由 DeepSeek 回答'}</span></> : <><Search size={13} /><span>只在本机匹配原文</span></>}
              </div>
              {!settings.aiReady && (
                <button className="btn secondary wide small" onClick={() => navigate('settings')}><Sparkles size={13} /> 设置 AI 模型</button>
              )}
            </div>

            {workspace.questions.length > 0 && (
              <div className="card inspector-card ask-history-card">
                <h3>最近提问 <span className="h-count">{workspace.questions.length}</span></h3>
                <div className="question-history">
                  {[...workspace.questions].reverse().slice(0, 5).map((qa) => (
                    <button key={qa.id} className="question-history-row" onClick={() => { setQuestion(qa.question); inputRef.current?.focus(); }}>
                      <span className="question-history-icon"><MessageSquareText size={13} /></span>
                      <span>
                        <strong>{qa.question}</strong>
                    <small>{formatDateTime(qa.createdAt)} · {qa.engine === 'deepseek' ? (settings.provider === 'ollama' ? '本机 Ollama' : 'DeepSeek') : '本地查找'}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

          </aside>
        </div>
      </div>
    </>
  );
}

function QAItem({
  qa,
  chatMap,
  onCite,
  onFollowUp,
}: {
  qa: QAEntry;
  chatMap: Map<string, import('../../shared/types').Chat>;
  onCite: (id: string) => void;
  onFollowUp: (q: string) => void;
}) {
  const { settings } = useApp();
  return (
    <div className="qa-pair">
      <div className="qa-question-row">
        <div className="qa-question">
          <p>{qa.question}</p>
          <div className="qa-question-meta"><span>{qa.scope.label}</span><i /><time>{formatDateTime(qa.createdAt)}</time></div>
        </div>
        <span className="user-avatar"><User size={15} /></span>
      </div>
      <div className="qa-answer-row">
        <span className="bot-avatar"><Bot size={16} /></span>
        <div className="qa-answer-card">
          <div className="qa-answer-head">
                      <div><strong>拾语</strong>{qa.engine === 'deepseek' ? <EngineBadge engine={qa.engine} provider={settings.provider} /> : <span className="badge-soft">本地查找</span>}</div>
          </div>
          <RichAnswer text={qa.answer} citedIds={qa.citedMessageIds} onCite={onCite} />
          {qa.citedMessageIds.length > 0 && (
            <div className="qa-sources">
              <div className="qa-sources-head"><span>引用来源</span></div>
              <div className="qa-source-list">
                {qa.citedMessageIds.map((id, i) => {
                  return <SourceItem key={id} id={id} index={i + 1} onCite={onCite} />;
                })}
              </div>
            </div>
          )}
          {qa.followUps.length > 0 && (
            <div className="qa-followups">
              <span>继续追问</span>
              {qa.followUps.map((f, i) => <button key={i} onClick={() => onFollowUp(f)}>{f} <ArrowRight size={11} /></button>)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SourceItem({ id, index, onCite }: { id: string; index: number; onCite: (id: string) => void }) {
  const { workspace } = useApp();
  const msg = workspace.messages.find((m) => m.id === id);
  const chat = workspace.chats.find((c) => c.id === msg?.chatId);
  if (!msg) return null;
  return (
    <button type="button" className="qa-source-item" onClick={() => onCite(id)}>
      <span className="qa-source-index">{index}</span>
      <span className="qa-source-main">
        <span className="qa-source-meta">
          <strong>{chat?.name || '未知聊天'}</strong>
          {chat && <PlatformBadge platform={chat.platform} />}
          <span>{msg.senderName}</span>
          <time>{formatDateTime(msg.timestamp)}</time>
        </span>
        <span className="qa-source-text">{msg.type === 'text' ? msg.text : `[${{ image: '图片', voice: '语音', video: '视频', file: '文件', sticker: '表情', link: '链接', location: '位置', system: '系统消息', other: '其他' }[msg.type] || '附件'}] ${msg.mediaName || msg.text}`}</span>
      </span>
      <ArrowRight size={13} />
    </button>
  );
}

function formatDateRange(start: string, end: string): string {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  if (start === end) return `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}日`;
  if (s.getFullYear() === e.getFullYear()) {
    if (s.getMonth() === e.getMonth()) return `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}–${e.getDate()}日`;
    return `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}日 – ${e.getMonth() + 1}月${e.getDate()}日`;
  }
  return `${start} 至 ${end}`;
}
