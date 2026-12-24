import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  CircleStop,
  Layers,
  MessageSquareText,
  Network,
  Search,
  Settings2,
  Sparkles,
  Sprout,
  UserRound,
  UsersRound,
  XCircle,
} from 'lucide-react';
import { Modal, cx } from '../components';
import { useApp } from '../context';
import {
  analyzeBatchCoverage,
  planBatchSummaryTasks,
  type BatchAspect,
  type BatchChatCoverage,
  type BatchSummaryJobSnapshot,
  type BatchSummaryRequest,
} from '../../shared/batchSummary';

type ChatFilter = 'all' | 'missing' | 'pending' | 'ready';

const ASPECT_META: Array<{ key: BatchAspect; label: string; description: string; icon: ComponentType<{ size?: number }> }> = [
  {
    key: 'chatSummary', label: '聊天总结', icon: MessageSquareText,
    description: '每个会话单独生成：深度摘要、关于你的总结、长期事实、关键点与待办。已有总结只补新消息。',
  },
  {
    key: 'memoryMap', label: '记忆导图', icon: Network,
    description: '按时间、事件、人物关系、偏好、话题和后续跟进，整理成可展开的多层导图；没有总结会先补总结。',
  },
  {
    key: 'myPortrait', label: '我的画像', icon: UserRound,
    description: '只分析你在该会话中的发言，深入归纳背景、偏好、边界、目标、沟通方式和变化，并保留原文证据。',
  },
  {
    key: 'otherPortrait', label: '对方画像', icon: UsersRound,
    description: '每个会话选发言最多的其他成员，单独分析对方自述、偏好、关系互动和沟通方式。群聊只选主要对象。',
  },
  {
    key: 'selfPortrait', label: '全局自我画像', icon: Sprout,
    description: '汇总多个会话的总结与长期记忆，做深层的跨关系自我分析：行为模式、需要、优势、盲点和行动建议。整批只调用 1 次。',
  },
];

const FILTER_META: Array<{ key: ChatFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'missing', label: '未总结' },
  { key: 'pending', label: '有新消息' },
  { key: 'ready', label: '已总结' },
];

function cleanError(error: unknown): string {
  return String((error as Error)?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function summaryStateLabel(state: BatchChatCoverage): string {
  if (state.summary === 'missing') return '未总结';
  if (state.summary === 'pending') return '有新消息 ' + state.pendingMessageCount.toLocaleString('zh-CN');
  return '已总结';
}

function shortDate(ts: number): string {
  if (!ts) return '';
  const date = new Date(ts);
  const now = new Date();
  if (date.getFullYear() === now.getFullYear()) return (date.getMonth() + 1) + '月' + date.getDate() + '日';
  return date.getFullYear() + '年' + (date.getMonth() + 1) + '月';
}

function providerLabel(job: BatchSummaryJobSnapshot): string {
  return job.provider === 'ollama' ? '本机 Ollama · ' + job.model : 'DeepSeek · ' + job.model;
}

function jobTitle(job: BatchSummaryJobSnapshot): string {
  if (job.status === 'running') return job.cancelling ? '正在停止批量总结…' : '批量 AI 总结进行中';
  if (job.status === 'done') return '批量 AI 总结已完成';
  if (job.status === 'cancelled') return '批量 AI 总结已停止';
  return '批量 AI 总结已中止';
}

export default function BatchSummaryModal({
  open,
  onClose,
  job,
  onJob,
}: {
  open: boolean;
  onClose: () => void;
  job: BatchSummaryJobSnapshot | null;
  onJob: (job: BatchSummaryJobSnapshot | null) => void;
}) {
  const app = useApp();
  const { workspace, settings, toast, navigate } = app;
  const [view, setView] = useState<'setup' | 'progress'>('setup');
  const [filter, setFilter] = useState<ChatFilter>('missing');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [aspects, setAspects] = useState<Set<BatchAspect>>(() => new Set<BatchAspect>(['chatSummary']));
  const [refreshExisting, setRefreshExisting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const previousStatus = useRef('');
  const previousJobId = useRef('');

  // Recompute once when the dialog opens instead of scanning the whole workspace on every app render.
  const coverage = useMemo(() => (open ? analyzeBatchCoverage(workspace) : null), [open, workspace]);
  const allChats = useMemo(() => {
    if (!coverage) return [];
    return [...workspace.chats].sort((a, b) => (coverage.chats[b.id]?.lastMessageAt || 0) - (coverage.chats[a.id]?.lastMessageAt || 0));
  }, [workspace.chats, coverage]);

  const filterCounts = useMemo(() => {
    const result = { all: 0, missing: 0, pending: 0, ready: 0 };
    if (!coverage) return result;
    for (const chat of workspace.chats) {
      const state = coverage.chats[chat.id];
      if (!state) continue;
      result.all += 1;
      result[state.summary] += 1;
    }
    return result;
  }, [coverage, workspace.chats]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allChats.filter((chat) => {
      const state = coverage?.chats[chat.id];
      if (!state) return false;
      if (filter !== 'all' && state.summary !== filter) return false;
      if (!needle) return true;
      return chat.name.toLowerCase().includes(needle) || (chat.members || []).some((name) => name.toLowerCase().includes(needle));
    });
  }, [allChats, coverage, filter, search]);

  const request = useMemo<BatchSummaryRequest>(() => ({
    chatIds: [...selected],
    aspects: [...aspects],
    refreshExisting,
  }), [selected, aspects, refreshExisting]);

  const plan = useMemo(() => {
    if (!coverage) return { tasks: [], autoSummaryCount: 0, uncoveredMessages: 0 };
    return planBatchSummaryTasks(workspace, request, coverage);
  }, [workspace, request, coverage]);

  const taskCounts = useMemo(() => {
    const counts: Record<BatchAspect, number> = { chatSummary: 0, memoryMap: 0, myPortrait: 0, otherPortrait: 0, selfPortrait: 0 };
    for (const task of plan.tasks) counts[task.aspect] += 1;
    return counts;
  }, [plan]);

  const coverageCounts = useMemo(() => {
    const counts = { summaryReady: 0, mapReady: 0, myReady: 0, otherReady: 0, myBlocked: 0, otherBlocked: 0, sourceChats: coverage?.sourceChatCount || 0 };
    if (!coverage) return counts;
    for (const state of Object.values(coverage.chats)) {
      if (state.summary === 'ready') counts.summaryReady += 1;
      if (state.memoryMap === 'ready') counts.mapReady += 1;
      if (state.myPortrait === 'ready') counts.myReady += 1;
      if (state.otherPortrait === 'ready') counts.otherReady += 1;
      if (state.myPortrait === 'blocked') counts.myBlocked += 1;
      if (state.otherPortrait === 'blocked') counts.otherBlocked += 1;
    }
    return counts;
  }, [coverage]);

  useEffect(() => {
    if (open) {
      setView(job?.status === 'running' ? 'progress' : 'setup');
      setError('');
    }
  }, [open]); // Deliberately only on open/close; later job progress updates must not reset this view.

  useEffect(() => {
    if (job?.status === 'running') setView('progress');
    const status = job?.status || '';
    if (previousStatus.current === 'running' && status && status !== 'running' && previousJobId.current === (job?.id || '')) {
      if (status === 'done') toast('批量 AI 总结已完成：成功 ' + (job?.succeeded || 0) + ' 项' + (job?.failed ? '，失败 ' + job.failed + ' 项' : '') + '。', job?.failed ? 'info' : 'success');
      else if (status === 'cancelled') toast('批量 AI 总结已停止；已完成的结果已保存。', 'info');
      else toast('批量 AI 总结已中止：' + (job?.lastError || '请查看失败详情。'), 'error');
    }
    previousStatus.current = status;
    previousJobId.current = job?.id || '';
  }, [job, toast]);

  // Drop selections that no longer exist after switching/restoring a workspace.
  useEffect(() => {
    const ids = new Set(workspace.chats.map((chat) => chat.id));
    setSelected((prev) => {
      if ([...prev].every((id) => ids.has(id))) return prev;
      return new Set([...prev].filter((id) => ids.has(id)));
    });
  }, [workspace.chats]);

  const toggleChat = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = filtered.length > 0 && filtered.every((chat) => selected.has(chat.id));
  const toggleAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) for (const chat of filtered) next.delete(chat.id);
      else for (const chat of filtered) next.add(chat.id);
      return next;
    });
  };

  const toggleAspect = (aspect: BatchAspect) => {
    setAspects((prev) => {
      const next = new Set(prev);
      if (next.has(aspect)) next.delete(aspect); else next.add(aspect);
      return next;
    });
  };

  const pendingBlocked = aspects.has('otherPortrait') || aspects.has('myPortrait');
  const selectForMessage = selected.size === 0 ? '先选择要处理的聊天。' : plan.tasks.length === 0
    ? '当前选择没有需要处理的内容。可以勾选“重新生成已有导图和画像”，或改选尚未总结/有更新的会话。'
    : '';

  const start = async () => {
    if (starting || plan.tasks.length === 0) return;
    setStarting(true);
    setError('');
    try {
      const snapshot = await window.shiyu.startBatchSummary(request);
      onJob(snapshot);
      setView('progress');
    } catch (err) {
      setError(cleanError(err));
    } finally {
      setStarting(false);
    }
  };

  const cancel = async () => {
    try {
      const snapshot = await window.shiyu.cancelBatchSummary();
      if (snapshot) onJob(snapshot);
    } catch (err) {
      setError(cleanError(err));
    }
  };

  const startNew = () => {
    setError('');
    setView('setup');
  };

  if (!open) return null;

  if (view === 'progress' && job) {
    const remaining = Math.max(0, job.total - job.completed);
    const percent = job.total ? Math.min(100, Math.round((job.completed / job.total) * 100)) : 100;
    const recent = [...job.results].slice(-6).reverse();
    const failures = job.results.filter((result) => result.status === 'failed');
    const running = job.status === 'running';
    const footer = running ? (
      <>
        <span className="batch-footer-note">关闭弹窗后会继续在后台运行；退出拾语会停止尚未开始的项。</span>
        <div className="modal-footer-actions">
          <button className="btn secondary" onClick={onClose}>关闭弹窗</button>
          <button className="btn danger" onClick={() => void cancel()} disabled={!!job.cancelling}>
            {job.cancelling ? <span className="spinner" /> : <CircleStop size={15} />}
            {job.cancelling ? '当前项完成后停止…' : '停止任务'}
          </button>
        </div>
      </>
    ) : (
      <>
        <span className="batch-footer-note">已生成的内容已自动保存；可回到聊天或画像页查看，也可以再开一批处理其他内容。</span>
        <div className="modal-footer-actions">
          <button className="btn secondary" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={startNew}><PlusIcon /> 新建一批</button>
        </div>
      </>
    );
    return (
      <Modal
        open={open} width={820} title={jobTitle(job)} icon={running ? <Sparkles size={17} /> : job.status === 'done' ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}
        subtitle={providerLabel(job) + ' · 每项独立调用并立即保存；不会合并原始聊天。'}
        onClose={onClose} footer={footer} bodyClass="batch-progress-body"
      >
        {error && <div className="inline-alert error"><AlertTriangle size={15} /><span>{error}</span></div>}
        <div className={cx('batch-result-hero', running ? 'is-running' : job.status === 'done' ? 'is-done' : 'is-stopped')}>
          <div className="batch-result-top">
            <div>
              <span className="batch-eyebrow">{running ? '正在批量处理' : '任务结果'}</span>
              <h3>{running ? (job.cancelling ? '正在等待当前项完成，随后停止…' : '已处理 ' + job.completed.toLocaleString('zh-CN') + ' / ' + job.total.toLocaleString('zh-CN') + ' 项') : jobTitle(job)}</h3>
            </div>
            <strong className="batch-percent">{percent}%</strong>
          </div>
          <div className="batch-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={job.total} aria-valuenow={job.completed}><span style={{ width: percent + '%' }} /></div>
          <div className="batch-result-stats">
            <span>已完成 <b>{job.completed}</b> / {job.total}</span>
            <span className="is-ok">成功 <b>{job.succeeded}</b></span>
            <span className={job.failed ? 'is-bad' : ''}>失败 <b>{job.failed}</b></span>
            {remaining > 0 && !running && <span>未执行 <b>{remaining}</b></span>}
          </div>
        </div>

        {running && job.current && (
          <div className="batch-current-card">
            <span className="batch-current-index">{job.current.index + 1} / {job.total}</span>
            <div>
              <strong>{job.current.task.title}</strong>
              <p>{job.current.progress || '正在调用 AI 并整理结果…'}</p>
            </div>
            <span className="spinner" />
          </div>
        )}

        {!running && job.status === 'done' && job.failed === 0 && (
          <div className="inline-alert success"><CheckCircle2 size={15} /><span>本批全部完成。共写入 {job.succeeded.toLocaleString('zh-CN')} 项结果；会话总结、记忆导图、人物画像与全局自我画像各自独立保存。</span></div>
        )}
        {job.stopReason && <div className="inline-alert error"><AlertTriangle size={15} /><span>{job.stopReason}</span></div>}
        {job.lastError && job.status !== 'done' && <div className="inline-alert error"><AlertTriangle size={15} /><span>最近错误：{job.lastError}</span></div>}
        {job.uncoveredMessages > 0 && <p className="batch-small-note">聊天总结任务将处理约 {job.uncoveredMessages.toLocaleString('zh-CN')} 条尚未纳入上下文的记录；较长会话会自动分段阅读，实际调用次数会多于任务数。</p>}
        {job.autoSummaryCount > 0 && <p className="batch-small-note">其中 {job.autoSummaryCount} 个聊天总结是为生成记忆导图而自动补齐的前置步骤。</p>}

        {failures.length > 0 && (
          <section className="batch-failure-list">
            <h4><XCircle size={14} /> 失败项（{failures.length}）</h4>
            {failures.map((item, index) => <div className="batch-failure-row" key={item.taskId + ':' + index}><span>{item.title}</span><small>{item.message}</small></div>)}
          </section>
        )}

        {recent.length > 0 && (
          <section className="batch-recent">
            <h4>最近处理</h4>
            <div className="batch-recent-list">
              {recent.map((item, index) => (
                <div className={cx('batch-recent-row', item.status === 'failed' && 'is-failed')} key={item.taskId + ':' + item.at + ':' + index}>
                  {item.status === 'failed' ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
                  <span>{item.title}</span>
                  <small>{item.message}</small>
                </div>
              ))}
            </div>
          </section>
        )}
        {running && <p className="batch-small-note">关闭弹窗不会中断任务；首页「批量 AI 总结」按钮会显示进度，重新点开可继续查看或停止。退出软件后，未开始的任务需要重新勾选。</p>}
      </Modal>
    );
  }

  const aiReady = settings.aiReady;
  const provider = settings.provider === 'ollama' ? '本机 Ollama · ' + settings.ollamaModel : 'DeepSeek · ' + settings.model;

  const footer = (
    <>
      <span className="batch-footer-note">
        {aiReady ? '逐项调用 ' + provider + '；原始聊天只发送到你在设置中配置的服务。' : '还没有配置可用的 AI。'}
        {plan.tasks.length > 0 && <> 将执行 <b>{plan.tasks.length}</b> 项。</>}
      </span>
      <div className="modal-footer-actions">
        <button className="btn secondary" onClick={onClose}>取消</button>
        <button className="btn primary" onClick={() => void start()} disabled={starting || !aiReady || plan.tasks.length === 0}>
          {starting ? <span className="spinner" /> : <Sparkles size={15} />}
          {starting ? '正在启动…' : plan.tasks.length ? '开始批量总结（' + plan.tasks.length + ' 项）' : '开始批量总结'}
        </button>
      </div>
    </>
  );

  return (
    <Modal
      open={open} width={980} title="批量 AI 总结" icon={<Layers size={18} />}
      subtitle="选多个聊天，再选要生成的内容。每项分别调用 AI、分别保存到对应会话；可先小批试用。"
      onClose={onClose} footer={footer} bodyClass="batch-modal-body"
    >
      {!aiReady && (
        <div className="inline-alert error batch-ai-warning">
          <Settings2 size={15} />
          <span>还没有可用的 AI。批量总结需要先在设置中配置 DeepSeek API Key，或切换到本机 Ollama。</span>
          <button className="btn secondary" onClick={() => { onClose(); navigate('settings'); }}>前往设置</button>
        </div>
      )}
      {error && <div className="inline-alert error"><AlertTriangle size={15} /><span>{error}</span></div>}

      <div className="batch-section-head">
        <div><h3>1. 选择聊天</h3><p>默认按最近有消息排序。可搜索名称、按总结状态筛选；未总结的会话最多。</p></div>
        <span className="batch-selected-count">已选 <b>{selected.size}</b> 个会话</span>
      </div>
      <div className="batch-picker-tools">
        <label className="batch-search"><Search size={14} /><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索聊天名或成员…" aria-label="搜索聊天" /></label>
        <div className="batch-filter-tabs" role="tablist" aria-label="按总结状态筛选">
          {FILTER_META.map((item) => (
            <button key={item.key} role="tab" aria-selected={filter === item.key} className={cx('batch-filter-tab', filter === item.key && 'active')} onClick={() => setFilter(item.key)}>
              {item.label} <span>{filterCounts[item.key]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="batch-select-toolbar">
        <span>当前显示 <b>{filtered.length}</b> 个{search.trim() ? '（已搜索）' : ''}</span>
        <div>
          <button className="text-btn" onClick={toggleAllVisible} disabled={filtered.length === 0}>{allVisibleSelected ? '取消当前筛选' : '全选当前 ' + filtered.length + ' 个'}</button>
          <button className="text-btn" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>清空选择</button>
        </div>
      </div>
      <div className="batch-chat-list" role="group" aria-label="选择聊天">
        {filtered.length === 0 ? (
          <div className="batch-empty">没有符合筛选的聊天。换一个筛选或清空搜索试试。</div>
        ) : filtered.map((chat) => {
          const state = coverage!.chats[chat.id];
          const checked = selected.has(chat.id);
          return (
            <label key={chat.id} className={cx('batch-chat-row', checked && 'selected')} title={chat.name}>
              <input type="checkbox" checked={checked} onChange={() => toggleChat(chat.id)} aria-label={'选择 ' + chat.name} />
              <span className={cx('batch-chat-kind', chat.kind)}>{chat.kind === 'group' ? '群' : '私'}</span>
              <span className="batch-chat-name">{chat.name}</span>
              <span className={cx('batch-chat-state', 'is-' + state.summary)}>{summaryStateLabel(state)}</span>
              <span className="batch-chat-meta">{state.messageCount.toLocaleString('zh-CN')} 条{state.lastMessageAt ? ' · ' + shortDate(state.lastMessageAt) : ''}</span>
            </label>
          );
        })}
      </div>

      <div className="batch-section-head batch-aspects-head">
        <div><h3>2. 选择要生成的内容</h3><p>可多选。只勾选「聊天总结」最省额度；记忆导图没有总结时会先自动补总结。</p></div>
        <button className="text-btn" onClick={() => setAspects(new Set(ASPECT_META.map((item) => item.key)))}>全选内容</button>
      </div>
      <div className="batch-aspect-grid">
        {ASPECT_META.map((item) => {
          const ShapeIcon = item.icon;
          const active = aspects.has(item.key);
          let stat = '';
          if (item.key === 'chatSummary') stat = '已总结 ' + coverageCounts.summaryReady + ' / ' + workspace.chats.length;
          else if (item.key === 'memoryMap') stat = '已生成 ' + coverageCounts.mapReady + ' / ' + workspace.chats.length;
          else if (item.key === 'myPortrait') stat = '已生成 ' + coverageCounts.myReady + ' / ' + workspace.chats.length + (coverageCounts.myBlocked ? ' · ' + coverageCounts.myBlocked + ' 个无可分析文字' : '');
          else if (item.key === 'otherPortrait') stat = '已生成 ' + coverageCounts.otherReady + ' / ' + workspace.chats.length + (coverageCounts.otherBlocked ? ' · ' + coverageCounts.otherBlocked + ' 个无可分析文字' : '');
          else stat = coverage?.selfPortrait === 'ready' ? '已生成' : coverage?.selfPortrait === 'blocked' ? '暂无可汇总的已总结会话' : '未生成';
          return (
            <label key={item.key} className={cx('batch-aspect-card', active && 'selected')}>
              <input type="checkbox" checked={active} onChange={() => toggleAspect(item.key)} aria-label={item.label} />
              <span className="batch-aspect-icon"><ShapeIcon size={17} /></span>
              <span className="batch-aspect-copy">
                <strong>{item.label}</strong>
                <small>{item.description}</small>
                <em>{stat}{active ? ' · 本次 ' + taskCounts[item.key] + ' 项' : ''}</em>
              </span>
            </label>
          );
        })}
      </div>
      <label className={cx('batch-refresh-option', refreshExisting && 'checked')}>
        <input type="checkbox" checked={refreshExisting} onChange={(event) => setRefreshExisting(event.target.checked)} />
        <span><strong>重新生成已有的导图和画像</strong><small>开启后会重做已存在的记忆导图、我的画像、对方画像和全局自我画像，会增加 AI 调用；聊天总结始终只处理新增消息。</small></span>
      </label>

      {selected.size > 0 && plan.tasks.length > 0 && (
        <div className="batch-plan-card">
          <div className="batch-plan-title"><Sparkles size={15} /><strong>本次计划</strong><span>{selected.size} 个会话 · {plan.tasks.length} 项 AI 任务</span></div>
          <div className="batch-plan-pills">
            {ASPECT_META.filter((item) => taskCounts[item.key] > 0).map((item) => <span key={item.key}>{item.label} <b>{taskCounts[item.key]}</b></span>)}
          </div>
          <p>
            {plan.autoSummaryCount > 0 && <>其中 {plan.autoSummaryCount} 个聊天总结是为记忆导图自动补齐的前置步骤。 </>}
            {plan.uncoveredMessages > 0 && <>将处理约 {plan.uncoveredMessages.toLocaleString('zh-CN')} 条尚未纳入总结的记录。 </>}
            长会话会自动分段调用，实际 API 请求数可能多于任务数；关闭「重新生成」时，已完成的总结、导图和画像不会重复调用。
          </p>
          <div className="inline-alert"><AlertTriangle size={15} /><span>开始后会消耗你配置的 {provider} 额度。内容会按设置中的脱敏开关发送；请先小批试用确认效果。关闭弹窗后任务继续在后台运行，可随时点首页入口查看或停止。</span></div>
        </div>
      )}
      {selected.size > 0 && plan.tasks.length === 0 && <div className="inline-alert"><AlertTriangle size={15} /><span>{selectForMessage}</span></div>}
      {selected.size === 0 && <p className="batch-small-note">提示：点击「全选当前」可以一次勾选当前筛选的全部会话。首次批量建议先选少量会话试一次。</p>}
      {pendingBlocked && selected.size > 0 && <p className="batch-small-note">画像只分析能确认归属的文字发言；没有文字或无法确认发言人的成员会被自动跳过，不影响其他项。</p>}
    </Modal>
  );
}

function PlusIcon() {
  return <Sparkles size={15} />;
}
