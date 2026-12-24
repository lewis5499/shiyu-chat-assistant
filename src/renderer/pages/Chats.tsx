import TaskEditor from '../modals/TaskEditor';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Bot,
  BrainCircuit,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clock3,
  Copy,
  ExternalLink,
  FileText,
  History,
  Image as ImageIcon,
  Info,
  Lightbulb,
  Link2,
  MapPin,
  MessageCircle,
  MessageSquareText,
  Mic,
  Network,
  Paperclip,
  PencilLine,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Smile,
  Sparkles,
  Timer,
  UsersRound,
  WandSparkles,
  X,
} from 'lucide-react';
import { useApp } from '../context';
import { VoicePlayer } from '../controls';
import {
  Avatar,
  EmptyState,
  EngineBadge,
  EvidenceChip,
  Modal,
  PlatformBadge,
  Sparkline,
  StatusPill,
  cx,
  prettyDuration,
} from '../components';
import { HourBars, SentimentBars, TempMiniArea, TopicDonut, VolumeAreaChart } from '../charts';
import {
  buildDailySeries,
  buildSentimentSummary,
  buildTopics,
  median,
  temperatureFromMessages,
} from '../../main/engine/analytics';
import {
  formatDateTime,
  formatFullDateTime,
  formatRelativeTime,
  pad2,
  startOfDay,
  toDateKey,
} from '../../shared/periods';
import { contextDeltaMessages } from '../../shared/coverage';
import type { ChatDigest, ChatSummaryProgress, Message, ReplyResult } from '../../shared/types';
import ChatCorrectionModal from '../modals/ChatCorrectionModal';
import ChatMemoryMap from './ChatMemoryMap';

import { PersonPreview, PortraitPanel, usePeople } from './ChatPeople';

type ChatTab = 'people' | 'timeline' | 'memory' | 'map' | 'insights';

export default function Chats() {
  const app = useApp();
  const { workspace, activeChatId, focusMessageId, refresh, toast, navigate, openEvidence } = app;
  const [tab, setTab] = useState<ChatTab>('timeline');
  const [busy, setBusy] = useState(false);
  const [summaryProgress, setSummaryProgress] = useState<ChatSummaryProgress | null>(null);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [lightbox, setLightbox] = useState<Message | null>(null);
  const chat = workspace.chats.find((c) => c.id === activeChatId) || workspace.chats[0];
  const messages = useMemo(
    () => chat ? workspace.messages.filter((m) => m.chatId === chat.id).sort((a, b) => a.timestamp - b.timestamp) : [],
    [workspace.messages, chat?.id],
  );
  const context = chat ? workspace.contexts[chat.id] : undefined;
  const digests = useMemo(
    () => chat ? workspace.digests.filter((d) => d.chatId === chat.id).sort((a, b) => b.createdAt - a.createdAt) : [],
    [workspace.digests, chat?.id],
  );
  const pending = useMemo(() => {
    if (!context) return messages;
    return contextDeltaMessages(messages, context);
  }, [messages, context]);
  const people = usePeople(chat, messages, workspace.chatPortraits);
  const latestDigest = digests[0];

  useEffect(() => {
    setTab('timeline');
    people.setSelf(false);
    setReplyOpen(false);
    setLightbox(null);
    setCorrectionOpen(false);
  }, [chat?.id]);

  if (!chat) {
    return (
      <>
        <div className="page-head">
          <div><h1>聊天记录</h1></div>
        </div>
        <div className="page-body"><div className="card"><EmptyState icon={<MessageCircle size={24} />} title="还没有聊天记录" description={`从本机微信读取，或导入 QQ、微信等工具导出的聊天记录后，就能在左侧看到所有聊天。`} action={
          <div className="import-card-actions">
            <button className="btn primary" onClick={app.openWechatImport} disabled={app.importing}><MessageSquareText size={15} /> 从本机微信读取</button>
            <button className="btn secondary" onClick={app.openBatchImport} disabled={app.importing}><MessageCircle size={15} /> 批量导入</button>
            <button className="btn secondary" onClick={app.openImport} disabled={app.importing}><MessageCircle size={15} /> 选择文件</button>
            <button
              className="btn secondary"
              disabled={app.importing}
              onClick={async () => {
                if (workspace.tasks.length || workspace.questions.length) { navigate('settings'); return; }
                await window.shiyu.resetDemo();
                await refresh();
                toast('已导入示例数据。', 'success');
              }}
            >
              <Sparkles size={15} /> {workspace.tasks.length || workspace.questions.length ? '到设置中导入示例' : '导入示例数据'}
            </button>
          </div>
        } /></div></div>
      </>
    );
  }

  const progressText = summaryProgress
    ? summaryProgress.stage === 'chunk'
      ? (summaryProgress.current > 0 ? `分段阅读 ${summaryProgress.current}/${summaryProgress.total}` : '正在分段阅读…')
      : summaryProgress.stage === 'merge'
        ? `合并摘要 ${summaryProgress.current}/${summaryProgress.total}`
        : '整理最终摘要…'
    : '';
  const summaryLabel = busy
    ? (progressText || '正在整理…')
    : pending.length === 0 && context?.initialComplete
      ? '已总结全部消息'
      : !context?.initialComplete
        ? '总结全部历史消息'
        : `总结新消息（${pending.length} 条）`;

  async function summarize() {
    if (busy || !chat) return;
    if (pending.length === 0 && context?.initialComplete) {
      toast('这个聊天的总结已经是最新的。', 'info');
      return;
    }
    setBusy(true);
    setSummaryProgress(null);
    window.shiyu.onChatSummaryProgress((progress) => {
      if (progress.chatId === chat.id) setSummaryProgress(progress);
    });
    try {
      const res = await window.shiyu.summarizeChat({ chatId: chat.id });
      await refresh();
      if (res.unchanged) toast('这个聊天的总结已经是最新的。', 'info');
      else toast(`${res.digest?.mode === 'baseline' ? '已总结全部历史消息' : '已总结新增消息'}，使用${res.digest?.engine === 'deepseek' ? (app.settings.provider === 'ollama' ? ' 本机 Ollama' : ' DeepSeek') : '本地分析'}，当前是第 ${res.context.version} 版。`, 'success');
    } catch (error) {
      toast(`总结没有完成：${(error as Error).message}`, 'error');
    } finally {
      window.shiyu.offChatSummaryProgress();
      setSummaryProgress(null);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head chat-page-head">
        <div className="chat-title-block">
          <Avatar name={chat.name} chat={chat} size="xl" />
          <div>
            <h1>{chat.name} <PlatformBadge platform={chat.platform} /><span className="h1-soft">{chat.kind === 'group' ? '群聊' : '私聊'}</span></h1>
          </div>
        </div>
        <div className="page-actions">
          <button className="btn secondary" onClick={() => setReplyOpen(true)}><WandSparkles size={15} /> 回复建议</button>
          <button className="btn primary" onClick={summarize} disabled={busy || (pending.length === 0 && !!context?.initialComplete)} title="只有手动点击才会调用 AI 总结；消息多时会自动分段阅读、逐段压缩并合并。自动同步不会自动调用 AI。">
            {busy ? <span className="spinner" /> : pending.length === 0 && context?.initialComplete ? <Check size={15} /> : <Sparkles size={15} />}
            {summaryLabel}
          </button>
        </div>
      </div>

      <div className="page-body chat-page-body">
        <div className="tabs-row">
          <div className="tabs">
            <button className={tab === 'timeline' ? 'active' : ''} onClick={() => setTab('timeline')}><MessageCircle size={14} /> 聊天记录</button>
            <button className={tab === 'memory' ? 'active' : ''} onClick={() => setTab('memory')}><BookOpen size={14} /> 聊天总结 <span className="tab-count">{digests.length}</span></button>
            <button className={tab === 'people' ? 'active' : ''} onClick={() => setTab('people')}><UsersRound size={14} /> 人物画像</button>
            <button className={tab === 'map' ? 'active' : ''} onClick={() => setTab('map')}><Network size={14} /> 记忆导图</button>
            <button className={tab === 'insights' ? 'active' : ''} onClick={() => setTab('insights')}><BrainCircuit size={14} /> 统计分析</button>
          </div>
        </div>

        {tab === 'people' ? <PortraitPanel key={JSON.stringify([chat.id, people.active.id])} people={people}/> : (
        <div className="chat-layout">
          <div className="chat-main">
            {tab === 'timeline' && (
              <ChatTimeline
                key={chat.id + ':' + (focusMessageId || '')}
                chatName={chat.name}
                chatId={chat.id}
                messages={messages}
                focusMessageId={focusMessageId}
                onLightbox={setLightbox}
              />
            )}
            {tab === 'memory' && <ChatMemory key={chat.id} digests={digests} onEvidence={openEvidence} onSummarize={summarize} onCorrect={() => setCorrectionOpen(true)} canCorrect={!!latestDigest && !!context} busy={busy} pending={pending.length} />}
            {tab === 'map' && <ChatMemoryMap chatId={chat.id} chatName={chat.name} digests={digests} context={context} />}
            {tab === 'insights' && <ChatInsights messages={messages} chatColor={chat.color} />}
          </div>
          <ChatInspector
            people={people}
            openPeople={() => setTab('people')}
            chat={chat}
            context={context}
            messages={messages}
            digests={digests}
            onSummarize={summarize}
            onCorrect={() => setCorrectionOpen(true)}
            canCorrect={!!latestDigest && !!context}
            busy={busy}
            pending={pending.length}
          />
        </div>)}
      </div>

      <Modal
        open={!!lightbox}
        title={lightbox?.mediaName || '图片预览'}
        subtitle={lightbox ? `${chat.name} · ${lightbox.senderName} · ${formatFullDateTime(lightbox.timestamp)}` : ''}
        width={860}
        onClose={() => setLightbox(null)}
        bodyClass="lightbox-body"
      >
        {lightbox?.mediaRef ? (
          <img className="lightbox-image" src={window.shiyu.mediaUrl(lightbox.mediaRef)} alt={lightbox.mediaName || '图片'} />
        ) : (
          <EmptyState compact icon={<ImageIcon size={22} />} title="这条记录没有附带图片文件" description="当前记录只有占位信息。导入含有原图的拾语归档后，可以在这里预览。" />
        )}
        {lightbox?.text && <p className="lightbox-caption">{lightbox.text}</p>}
      </Modal>

      <ChatCorrectionModal
        open={correctionOpen && !!context && !!latestDigest}
        chatId={chat.id}
        chatName={chat.name}
        context={context}
        digest={latestDigest}
        onClose={() => setCorrectionOpen(false)}
        onUpdated={async () => { await refresh(); }}
      />

      {replyOpen && <ReplyDrawer chatId={chat.id} chatName={chat.name} onClose={() => setReplyOpen(false)} />}
    </>
  );
}

function ChatTimeline({
  chatId,
  chatName,
  messages,
  focusMessageId,
  onLightbox,
}: {
  chatId: string;
  chatName: string;
  messages: Message[];
  focusMessageId: string | null;
  onLightbox: (m: Message) => void;
}) {
  const { toast, workspace, navigate } = useApp();
  const [source, setSource] = useState<Message>();
  const [earlier, setEarlier] = useState(30);
  const [later, setLater] = useState(20);
  const focusedRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const idx = useMemo(() => focusMessageId ? messages.findIndex(m => m.id === focusMessageId) : -1, [messages, focusMessageId]);
  const hidden = Math.max(0, (idx >= 0 ? idx : messages.length) - earlier);
  const end = idx >= 0 ? Math.min(messages.length, idx + later + 1) : messages.length;
  useEffect(() => {
    if (!focusMessageId) return;
    const frame = window.requestAnimationFrame(() => focusedRef.current?.scrollIntoView({ block: 'center' }));
    return () => window.cancelAnimationFrame(frame);
  }, [focusMessageId]);

  useEffect(() => {
    if (focusMessageId) return;
    const frame = window.requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [chatId, focusMessageId]);

  const visible = messages.slice(hidden, end);
  let lastDay = '';
  const groups: { day: string; items: Message[] }[] = [];
  for (const m of visible) {
    const day = toDateKey(m.timestamp);
    if (day !== lastDay) {
      groups.push({ day, items: [] });
      lastDay = day;
    }
    groups[groups.length - 1].items.push(m);
  }

  async function openAttachment(m: Message) {
    if (!m.mediaRef) {
      toast('这条记录只有附件名称，这台电脑上没有原始文件。', 'info');
      return;
    }
    try {
      await window.shiyu.openMedia(m.mediaRef);
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  }

  return (
    <section className="card chat-timeline-card">
      {source && <TaskEditor message={source} close={() => setSource(undefined)}/>}
      <div className="timeline-scroll" ref={scrollRef}>
        {hidden > 0 && (
          <div className="load-more-wrap">
            <button className="btn secondary small" onClick={() => {
              const el = scrollRef.current;
              const previous = el?.scrollHeight ?? 0;
              setEarlier(n => n + 40);
              window.requestAnimationFrame(() => { if (el) el.scrollTop += el.scrollHeight - previous; });
            }}>
              <ChevronDown size={14} /> 再显示 {Math.min(40, hidden)} 条更早的消息
            </button>
            <span>还有 {hidden} 条更早的消息</span>
          </div>
        )}
        {groups.map((group) => (
          <div key={group.day} className="timeline-group">
            <div className="day-divider"><span>{formatDayLabel(group.day)}</span></div>
            {group.items.map((m) => {
              if (m.type === 'system') {
                return <div key={m.id} ref={m.id === focusMessageId ? focusedRef : undefined} className={cx('system-message', m.id === focusMessageId && 'is-focused')}><Info size={12} /> {m.text} <time>{formatHourMinute(m.timestamp)}</time></div>;
              }
              const focused = m.id === focusMessageId;
              const isImage = m.type === 'image' || m.type === 'sticker';
              return (
                <div
                  key={m.id}
                  ref={focused ? focusedRef : undefined}
                  className={cx('message-row', m.isSelf && 'is-self', focused && 'is-focused', m.type === 'sticker' && 'is-sticker')}
                >
                  {!m.isSelf && <Avatar name={m.senderName} color={m.senderName === '周然' ? '#c78356' : m.senderName === '许妍' ? '#9a6b8c' : m.senderName === '陈屿' ? '#54739f' : m.senderName === '顾宁' ? '#a55f70' : '#5f7d8d'} size="sm" />}
                  <div className="message-content">
                    <div className="message-meta">
                      <strong>{m.isSelf ? workspace.selfName : m.senderName}</strong>
                      {m.isSelf && <span className="self-tag">本人</span>}
                      <time>{formatHourMinute(m.timestamp)}</time>
                      <button className="sy-to-task" title="从这条消息创建待办" onClick={() => setSource(m)}>＋ 待办</button>
                      {m.quotedText && <span className="quoted-inline">引用：{m.quotedText}</span>}
                    </div>
                    <div className={cx('message-bubble', `bubble-${m.type}`)}>
                      {isImage && (
                        m.mediaRef ? (
                          <button type="button" className={cx('media-image-btn', m.type === 'sticker' && 'sticker-btn')} onClick={() => onLightbox(m)}>
                            <img src={window.shiyu.mediaUrl(m.mediaRef)} alt={m.mediaName || '图片'} loading="lazy" />
                          </button>
                        ) : (
                        <div className="media-missing"><ImageIcon size={18} /><span>{m.mediaName ? `${m.mediaName}（原图未包含在导入记录中）` : '图片（导出文件未附原图）'}</span></div>
                        )
                      )}
                      {m.type === 'voice' && (
                        <div className="voice-block">
                          <div className="voice-label"><Mic size={14} /><span>语音 {prettyDuration(m.durationSec)}</span></div>
                          {m.mediaRef ? <VoicePlayer src={window.shiyu.mediaUrl(m.mediaRef)} durationSec={m.durationSec} /> : <span className="media-missing-text">没有找到语音文件</span>}
                        </div>
                      )}
                      {m.type === 'file' && (
                        <button type="button" className="file-block" onClick={() => openAttachment(m)}>
                          <span className="file-icon"><Paperclip size={18} /></span>
                          <span className="file-info"><strong>{m.mediaName || '附件'}</strong><small>{m.mediaRef ? '点击后用电脑上的默认程序打开' : '只有文件名，没有导入附件'}</small></span>
                          <ExternalLink size={14} />
                        </button>
                      )}
                      {m.type === 'link' && (
                        <div className="link-block">
                          <div className="link-title"><Link2 size={15} /><strong>{m.text}</strong></div>
                          {m.url && <span className="link-url">{m.url}</span>}
                          {m.url && <button type="button" className="btn secondary small" onClick={() => window.shiyu.openExternal(m.url!).catch((e) => toast((e as Error).message, 'error'))}>打开链接 <ExternalLink size={12} /></button>}
                        </div>
                      )}
                      {m.type === 'location' && (
                        <div className="location-block"><MapPin size={17} /><div><strong>{m.text || m.mediaName}</strong><span>位置消息</span></div></div>
                      )}
                      {m.type === 'video' && (
                        <div className="media-missing"><ImageIcon size={18} /><span>{m.mediaName || '视频'}（没有找到视频文件）</span></div>
                      )}
                      {(m.type === 'text' || (isImage && m.type === 'image' && m.text && m.text !== m.mediaName && m.text !== `[${m.type}]`)) && m.text && (
                        <p className={cx('bubble-text', isImage && 'bubble-caption')}>{m.text}</p>
                      )}
                      {m.type === 'sticker' && m.text && m.text !== m.mediaName && <p className="bubble-caption">{m.text}</p>}
                    </div>
                    {isImage && m.mediaName && <div className="image-name">{m.mediaName}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
        {idx >= 0 && <div className="load-more-wrap">
          {end < messages.length && <button className="btn secondary small" onClick={() => setLater(n => n + 40)}>显示后续消息</button>}
          <button className="btn secondary small" onClick={() => navigate('chats', { chatId })}>回到最新</button>
        </div>}
        {messages.length === 0 && <EmptyState icon={<MessageCircle size={22} />} title="这个聊天还没有消息" />}
      </div>
    </section>
  );
}

function ChatMemory({
  digests,
  onEvidence,
  onSummarize,
  onCorrect,
  canCorrect,
  busy,
  pending,
}: {
  digests: ChatDigest[];
  onEvidence: (id: string) => void;
  onSummarize: () => void;
  onCorrect: () => void;
  canCorrect: boolean;
  busy: boolean;
  pending: number;
}) {
  const { settings } = useApp();
  const [visibleCount, setVisibleCount] = useState(20);
  const visibleDigests = digests.slice(0, visibleCount);
  return (
    <div className="memory-feed">
      <div className="memory-manual-note">AI 只在你手动点击总结按钮，或在纠偏对话框点「发送反馈」时调用；自动同步、打开或输入文字都不会自动分析历史、不消耗 token。</div>
      {pending > 0 && (
        <div className="inline-alert info compact">
          <RefreshCw size={14} />
          <div><strong>还有 {pending} 条新消息没有总结</strong></div>
          <button className="text-btn" onClick={onSummarize} disabled={busy}>现在总结 <ChevronRight size={13} /></button>
        </div>
      )}
      {digests.length === 0 && (
        <div className="card"><EmptyState icon={<BookOpen size={22} />} title="还没有整理过这个聊天" description="第一次总结会从头看完所有历史消息，并整理出摘要、关于你的总结、长期记忆和常聊的话题。消息多时会自动分段阅读、逐段压缩合并，再汇总；过程中顶部会显示进度。只有你点按钮时才会调用 AI，不会自动分析历史。" action={<button className="btn primary" onClick={onSummarize} disabled={busy}><Sparkles size={15} /> 总结全部历史消息</button>} /></div>
      )}
      {visibleDigests.map((d, digestIndex) => (
        <article className="card digest-card" key={d.id}>
          <div className="digest-head">
            <div className="digest-head-left">
              <span className={cx('digest-mode', d.mode === 'baseline' ? 'baseline' : 'incremental')}>
                {d.mode === 'baseline' ? <History size={12} /> : <Plus size={12} />}
                {d.mode === 'baseline' ? '全部历史' : `新增 ${d.messageCount} 条消息`}
              </span>
              <EngineBadge engine={d.engine} provider={settings.provider} />
            </div>
            <div className="digest-head-right">
              {d.editedAt && <span className="digest-edited"><PencilLine size={11} /> 已人工纠偏</span>}
              {digestIndex === 0 && canCorrect && (
                <button type="button" className="text-btn digest-correct-btn" onClick={onCorrect}>
                  <PencilLine size={13} /> 纠偏
                </button>
              )}
              <span className="digest-time">{formatDateTime(d.createdAt)}</span>
            </div>
          </div>
          <h3>{d.headline}</h3>
          <p className="digest-summary">{d.summary}</p>
          {d.selfSummary && (
            <div className="digest-self">
              <span className="mini-caption">关于你</span>
              <p>{d.selfSummary}</p>
            </div>
          )}
          {d.keyPoints.length > 0 && (
            <div className="digest-points">
              {d.keyPoints.map((k, i) => (
                <div className="digest-point" key={i}>
                  <span className={cx('digest-bullet', k.isNew && 'new')} />
                  <div>
                    <strong>{k.title} {k.isNew && <span className="new-dot-label">新</span>}</strong>
                    <p>{k.detail}</p>
                    <div className="digest-evidence">
                      {k.evidenceIds.slice(0, 2).map((id) => <EvidenceChip key={id} id={id} />)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="digest-bottom-grid">
            <div>
              <span className="mini-caption">新聊到的话题</span>
              <div className="tag-row">
                {d.newTopics.length ? d.newTopics.map((t, i) => <span className="soft-tag" key={i}>{t}</span>) : <span className="muted-hint">暂时没有新话题</span>}
              </div>
            </div>
            <div>
              <span className="mini-caption">下次可以接着聊</span>
              <ul className="next-focus-list">
                {d.nextFocus.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          </div>
          <div className="digest-foot">
            <span>{d.mode === 'baseline' ? `总结到 ${formatDateTime(d.toTs)}` : `新增消息的时间：${formatDateTime(d.fromTs)} 至 ${formatDateTime(d.toTs)}`}</span>
          </div>
        </article>
      ))}
      {visibleCount < digests.length && (
        <button className="btn secondary small digest-more-btn" onClick={() => setVisibleCount((n) => n + 20)}>
          再显示 {Math.min(20, digests.length - visibleCount)} 条更早的总结
        </button>
      )}
    </div>
  );
}

function ChatInspector({
  people,
  openPeople,
  chat,
  context,
  messages,
  digests,
  onSummarize,
  onCorrect,
  canCorrect,
  busy,
  pending,
}: {
  people: ReturnType<typeof usePeople>;
  openPeople: () => void;
  chat: NonNullable<ReturnType<typeof useApp>['workspace']['chats'][number]>;
  context: ReturnType<typeof useApp>['workspace']['contexts'][string] | undefined;
  messages: Message[];
  digests: ChatDigest[];
  onSummarize: () => void;
  onCorrect: () => void;
  canCorrect: boolean;
  busy: boolean;
  pending: number;
}) {
  const coverage = context?.initialComplete ? Math.min(100, Math.round((context.coveredMessageCount / Math.max(1, messages.length)) * 100)) : 0;
  return (
    <aside className="chat-inspector">
      <div className="card inspector-card context-card">
        <div className="inspector-title-row">
          <h3>聊天上下文</h3>
          {canCorrect && <button type="button" className="text-btn" onClick={onCorrect}><PencilLine size={13} /> 纠偏</button>}
        </div>
        <section className="inspector-section">
          <h4>摘要</h4>
          {context?.rollingSummary ? (
            <div className="rolling-summary">{latestRollingSummary(context.rollingSummary)}</div>
          ) : (
            <p className="inspector-empty">总结后会显示在这里</p>
          )}
        </section>
        <PersonPreview people={people} self={false} open={openPeople}/>
        <PersonPreview people={people} self={true} open={openPeople}/>
        {context?.selfSummary && <details className="person-legacy">
          <summary>之前的「关于你」总结</summary>
          <div className="rolling-summary self-summary">{context.selfSummary}</div>
        </details>}
        <section className="inspector-section">
          <h4>长期记忆 <span>{context?.facts.length || 0}</span></h4>
          {context?.facts?.length ? (
            <ul className="fact-list">
              {context.facts.slice(-7).reverse().map((f) => (
                <li key={f.id}>
                  <span className={cx('fact-kind', `fact-${f.kind}`)}>{ { person: '人物', preference: '偏好', event: '事件', topic: '话题' }[f.kind] }</span>
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
          ) : <p className="inspector-empty">还没有记录</p>}
        </section>
        <section className="inspector-section">
          <h4>常聊的话题</h4>
          <div className="tag-row">
            {context?.themes?.length ? context.themes.slice(-7).map((t) => <span className="soft-tag" key={t}>{t}</span>) : <span className="muted-hint">还没有记录</span>}
          </div>
        </section>
        {context?.correctionNotes?.length ? (
          <section className="inspector-section">
            <h4>人工纠偏 <span>{context.correctionNotes.length}</span></h4>
            <ul className="correction-note-list compact">
              {context.correctionNotes.slice(-3).reverse().map((note) => (
                <li key={note.id}><span>{note.text}</span></li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </aside>
  );
}

function ChatInsights({ messages, chatColor }: { messages: Message[]; chatColor: string }) {
  const { workspace } = useApp();
  const analysis = useMemo(() => {
    const textMessages = messages.filter((m) => m.type === 'text' && m.text);
    const start = messages[0]?.timestamp ?? Date.now();
    const end = (messages[messages.length - 1]?.timestamp ?? Date.now()) + 1;
    const topics = buildTopics(messages);
    const sentiment = buildSentimentSummary(messages, [], start, Math.max(end, start + 1));
    const now = Date.now();
    const daily = buildDailySeries(messages, startOfDay(now - 29 * 86400000), startOfDay(now + 86400000)).map((d) => {
      const dt = new Date(`${d.date}T00:00:00`);
      return { date: d.date, label: `${dt.getMonth() + 1}/${dt.getDate()}`, count: d.count, temperature: d.temperature, fullLabel: d.date };
    });
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: messages.filter((m) => new Date(m.timestamp).getHours() === hour).length }));
    const selfGaps: number[] = [];
    const otherGaps: number[] = [];
    for (let i = 1; i < messages.length; i += 1) {
      const prev = messages[i - 1];
      const cur = messages[i];
      if (prev.senderId === cur.senderId) continue;
      const gap = cur.timestamp - prev.timestamp;
      if (gap < 0 || gap > 24 * 3600 * 1000) continue;
      (cur.isSelf ? selfGaps : otherGaps).push(gap);
    }
    const avgChars = textMessages.length ? Math.round(textMessages.reduce((s, m) => s + m.text.length, 0) / textMessages.length) : 0;
    const activeDays = new Set(messages.map((m) => toDateKey(m.timestamp))).size;
    return { topics, sentiment, daily, hours, selfGaps, otherGaps, avgChars, activeDays, textCount: textMessages.length };
  }, [messages]);
  const { topics, sentiment, daily, hours, selfGaps, otherGaps, avgChars, activeDays, textCount } = analysis;
  const selfMedian = Math.round(median(selfGaps) / 60000);
  const otherMedian = Math.round(median(otherGaps) / 60000);
  const mediaCount = messages.filter((m) => m.type !== 'text').length;
  const displaySentimentDaily = sentiment.daily.length > 60 ? sentiment.daily.filter((_, i) => i % Math.ceil(sentiment.daily.length / 40) === 0) : sentiment.daily;
  return (
    <div className="chat-insights">
      <section className="stat-strip compact-stats">
        <div className="stat-card accent"><div className="stat-top"><span>消息总数</span><span className="stat-icon"><MessageCircle size={16} /></span></div><div className="stat-value-row"><strong>{messages.length}</strong><span className="stat-unit">条</span></div></div>
        <div className="stat-card"><div className="stat-top"><span>平均每条字数</span><span className="stat-icon"><FileText size={16} /></span></div><div className="stat-value-row"><strong>{avgChars}</strong><span className="stat-unit">字</span></div></div>
        <div className="stat-card"><div className="stat-top"><span>媒体消息</span><span className="stat-icon"><ImageIcon size={16} /></span></div><div className="stat-value-row"><strong>{mediaCount}</strong><span className="stat-unit">条</span></div></div>
        <div className="stat-card"><div className="stat-top"><span title="本地积极/消极词表估算，不是 AI 语义判断；仅作趋势参考">情绪估算</span><span className="stat-icon"><Sparkles size={16} /></span></div><div className="stat-value-row"><strong>{sentiment.temperature}</strong><span className="stat-unit">/ 100</span></div></div>
      </section>
      <div className="insight-grid">
        <section className="card report-section">
          <div className="section-head"><div className="section-head-title"><span className="section-icon"><MessageCircle size={16} /></span><div><h3>近 30 天消息数量</h3></div></div></div>
          <VolumeAreaChart data={daily} height={220} />
        </section>
        <section className="card report-section">
          <div className="section-head"><div className="section-head-title"><span className="section-icon"><BrainCircuit size={16} /></span><div><h3>情绪估算与活跃时间</h3></div></div></div>
          <SentimentBars positive={sentiment.positive} neutral={sentiment.neutral} negative={sentiment.negative} />
          <div className="sentiment-legend"><span><i className="positive" /> 积极 {sentiment.positive}%</span><span><i className="neutral" /> 中性 {sentiment.neutral}%</span><span><i className="negative" /> 消极 {sentiment.negative}%</span></div>
          <p className="sentiment-note">按本地积极 / 消极词表估算（只统计文字，已排除图片、语音等媒体占位）。反话、表情和上下文可能判断不准，仅作趋势参考。</p>
          <HourBars data={hours} />
        </section>
        <section className="card report-section">
          <div className="section-head"><div className="section-head-title"><span className="section-icon"><CircleDot size={16} /></span><div><h3>话题分布</h3></div></div></div>
          <TopicDonut topics={topics} height={216} />
        </section>
        <section className="card report-section">
          <div className="section-head"><div className="section-head-title"><span className="section-icon"><Timer size={16} /></span><div><h3>回复间隔</h3></div></div></div>
          <div className="reply-rhythm-grid">
            <div className="rhythm-card mine"><span>我回复对方</span><strong>{selfGaps.length ? `${selfMedian} 分钟` : '—'}</strong><small>中位数，共 {selfGaps.length} 次</small></div>
            <div className="rhythm-card theirs"><span>对方回复我</span><strong>{otherGaps.length ? `${otherMedian} 分钟` : '—'}</strong><small>中位数，共 {otherGaps.length} 次</small></div>
          </div>
        </section>
      </div>
    </div>
  );
}

function ReplyDrawer({ chatId, chatName, onClose }: { chatId: string; chatName: string; onClose: () => void }) {
  const { workspace, settings, toast } = useApp();
  const [intent, setIntent] = useState('');
  const [tone, setTone] = useState('简洁');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReplyResult | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [error, setError] = useState('');
  const messages = workspace.messages.filter((m) => m.chatId === chatId).sort((a, b) => a.timestamp - b.timestamp);
  const last = [...messages].reverse().find((m) => !m.isSelf && m.type !== 'system') || messages[messages.length - 1];
  const tones = ['简洁', '温和', '直接', '幽默'];

  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, busy]);

  async function generate() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await window.shiyu.suggestReplies({ chatId, intent: intent.trim(), tone });
      setResult(res);
    } catch (err) {
      setError((err as Error).message);
      toast(`没有生成回复：${(err as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, index: number) {
    await navigator.clipboard.writeText(text);
    setCopied(index);
    window.setTimeout(() => setCopied((v) => (v === index ? null : v)), 1600);
  }

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <aside className="reply-drawer" role="dialog" aria-label="回复建议">
        <header className="drawer-head">
          <div>
            <h2>回复建议</h2>
            <p>给「{chatName}」的回复草稿</p>
          </div>
          <button className="icon-btn" onClick={onClose} disabled={busy} aria-label="关闭"><X size={17} /></button>
        </header>
        <div className="drawer-body">
          <div className="reply-last-message">
            <div className="reply-last-head"><span>对方最后一条消息</span><time>{last ? formatDateTime(last.timestamp) : ''}</time></div>
            <p>{last ? (last.type === 'text' ? last.text : `[${{ image: '图片', voice: '语音', video: '视频', file: '文件', sticker: '表情', link: '链接', location: '位置', system: '系统消息', other: '其他' }[last.type] || '附件'}] ${last.mediaName || last.text}`) : '还没有聊天记录'}</p>
          </div>
          <div className="reply-form">
            <label className="field">
              <span>你想怎么说？</span>
              <textarea rows={3} value={intent} onChange={(e) => setIntent(e.target.value)} placeholder="例如：先确认收到，告诉他我十点前会给排序，并约下午四点演示。" />
            </label>
            <div className="field">
              <span>语气</span>
              <div className="tone-row">
                {tones.map((t) => <button key={t} className={cx('tone-chip', tone === t && 'active')} onClick={() => setTone(t)}>{t}</button>)}
              </div>
            </div>
            <button className="btn primary wide" onClick={generate} disabled={busy}>
              {busy ? <span className="spinner" /> : <Sparkles size={15} />}
              {busy ? (settings.aiReady ? '正在生成 3 个回复…' : '正在用本地方式生成…') : result ? '再生成 3 个' : '生成 3 个回复'}
            </button>
            <div className="privacy-hint">
              <ShieldCheck size={12} />
              {settings.aiReady
                ? (settings.provider === 'ollama' ? '会把最近的聊天和你想表达的意思发送给本机 Ollama，不会自动发送消息。' : '会把最近的聊天和你想表达的意思发送给 DeepSeek，不会自动发送消息。')
                : '现在用本地规则生成。接入 DeepSeek 或本机 Ollama 后，内容会更贴合上下文。'}
            </div>
          </div>
          {error && <div className="inline-alert error compact"><Info size={14} /><div><span>{error}</span></div></div>}
          {result && (
            <div className="reply-results">
              <div className="reply-results-head">
                <h3>可以这样回复</h3>
                <EngineBadge engine={result.engine} provider={settings.provider} />
              </div>
              {result.drafts.map((d, i) => (
                <article className="draft-card" key={i}>
                  <div className="draft-top"><span>回复 {i + 1}</span><span>{result.tone}</span></div>
                  {d.angle && <div className="draft-angle"><Lightbulb size={12} /> 思路：{d.angle}</div>}
                  <p>{d.text}</p>
                  {d.rationale && <small>{d.rationale}</small>}
                  {d.avoid && <small className="draft-avoid">注意：{d.avoid}</small>}
                  <button className="btn secondary small" onClick={() => copy(d.text, i)}>
                    {copied === i ? <Check size={13} /> : <Copy size={13} />} {copied === i ? '已复制' : '复制这条'}
                  </button>
                </article>
              ))}
              <p className="reply-disclaimer"><Info size={12} /> 请核对事实和时间，再自行复制发送。</p>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function formatDayLabel(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diff = Math.round((today - date.getTime()) / 86400000);
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()];
  const prefix = diff === 0 ? '今天 · ' : diff === 1 ? '昨天 · ' : '';
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日 ${wd}`;
}

function formatHourMinute(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function latestRollingSummary(text: string): string {
  const logLines = text.split(/\n+/).filter((line) => /^【\d{4}-/.test(line));
  if (logLines.length === 0) return text;
  return logLines[logLines.length - 1].replace(/^【[^】]*】\s*/, '');
}
