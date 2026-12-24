import { deadline, isStaleTask } from '../../shared/tasks';
import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  HeartPulse,
  ListChecks,
  MessageSquareText,
  MessagesSquare,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useApp } from '../context';
import {
  EmptyState,
  EngineBadge,
  EvidenceChip,
  KeyPointCard,
  Sparkline,
  StatusPill,
  cx,
  formatBytes,
} from '../components';
import { VolumeAreaChart, ChartTip } from '../charts';
import { buildDailySeries, temperatureFromMessages } from '../../main/engine/analytics';
import {
  addDaysKey,
  endOfDay,
  findReport,
  formatDateTime,
  formatRelativeTime,
  resolvePeriod,
  startOfDay,
  toDateKey,
  weekdayName,
} from '../../shared/periods';
import type { Task } from '../../shared/types';

function buildSevenDays(workspace: ReturnType<typeof useApp>['workspace'], now: number) {
  const start = startOfDay(now - 6 * 86400000);
  const end = startOfDay(now + 86400000);
  return buildDailySeries(workspace.messages, start, end).map((d) => {
    const date = new Date(`${d.date}T00:00:00`);
    return {
      date: d.date,
      label: `${date.getMonth() + 1}/${date.getDate()}`,
      fullLabel: `${date.getMonth() + 1}月${date.getDate()}日 ${weekdayName(d.date ? date.getTime() : now)}`,
      count: d.count,
      temperature: d.temperature,
    };
  });
}

function pctChange(current: number, previous: number): string {
  if (previous === 0) return current > 0 ? '上期无数据' : '持平';
  const p = Math.round(((current - previous) / previous) * 100);
  return `${p >= 0 ? '+' : ''}${p}%`;
}

export default function Dashboard() {
  const app = useApp();
  const { workspace, navigate, refresh, toast, openImport, openWechatImport, openBatchImport, openBatchSummary, batchJob, importing, setReportPreset, openEvidence } = app;
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  const todayKey = toDateKey(now);
  const today = resolvePeriod('day', { anchorDate: todayKey });
  const yesterday = resolvePeriod('day', { anchorDate: addDaysKey(todayKey, -1) });
  const week = resolvePeriod('week', { anchorDate: todayKey });
  const tomorrowStart = startOfDay(now + 86400000);
  const todayStart = startOfDay(now);
  const todayMsgs = useMemo(
    () => workspace.messages.filter((m) => m.timestamp >= today.start && m.timestamp < today.end && m.type !== 'system'),
    [workspace.messages, today.start, today.end],
  );
  const yesterdayMsgs = useMemo(
    () => workspace.messages.filter((m) => m.timestamp >= yesterday.start && m.timestamp < yesterday.end && m.type !== 'system'),
    [workspace.messages, yesterday.start, yesterday.end],
  );
  const todayReport = findReport(workspace.reports, today.key, 'all');
  const weekReport = findReport(workspace.reports, week.key, 'all');
  const sevenDays = useMemo(() => buildSevenDays(workspace, now), [workspace.messages, now]);
  const activeChats = new Set(todayMsgs.map((m) => m.chatId)).size;
  const activeTasks = useMemo(() => {
    const wanted = new Set(workspace.tasks.flatMap((task) => task.sourceMessageIds || []));
    const sourceTimes = new Map<string, number>();
    if (wanted.size) {
      for (const message of workspace.messages) if (wanted.has(message.id)) sourceTimes.set(message.id, message.timestamp);
    }
    return workspace.tasks
      .filter((t) => t.status !== 'done' && !isStaleTask(t, sourceTimes))
      .sort((a, b) => {
        const order: Record<string, number> = { blocked: 0, doing: 1, todo: 2, done: 3 };
        return order[a.status] - order[b.status] || (a.dueAt ?? 9e15) - (b.dueAt ?? 9e15) || b.priority.localeCompare(a.priority);
      });
  }, [workspace.tasks, workspace.messages]);
  const blockedTasks = activeTasks.filter((t) => t.status === 'blocked').length;
  const temperature = todayReport?.sentiment.temperature ?? (todayMsgs.length ? temperatureFromMessages(todayMsgs) : 55);
  const tempDelta = todayReport?.sentiment.previousTemperature != null
    ? temperature - todayReport.sentiment.previousTemperature
    : 0;
  const tempSeries = sevenDays.map((d) => d.temperature);
  const dateLabel = `${new Date(now).getMonth() + 1}月${new Date(now).getDate()}日 · ${weekdayName(now)}`;
  const greetingHour = new Date(now).getHours();
  const greeting = greetingHour < 11 ? '上午好' : greetingHour < 14 ? '中午好' : greetingHour < 18 ? '下午好' : '晚上好';

  async function generateToday() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await window.shiyu.generateSummary({
        periodType: 'day',
        anchorDate: todayKey,
        scopeKey: 'all',
        force: false,
      });
      await refresh();
      toast(res.reused ? '今日简报已是最新，没有新的消息。' : `今日简报已更新 · 覆盖 ${res.report.messageCount} 条消息`, 'success');
    } catch (error) {
      toast(`生成总结没有成功：${(error as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  function openReport() {
    if (!todayReport) return;
    setReportPreset({ periodType: 'day', anchorDate: todayKey, scopeKey: 'all', nonce: Date.now() });
    navigate('reports');
  }

  if (workspace.messages.length === 0) {
    return (
      <>
        <PageHead dateLabel={dateLabel} onAsk={() => navigate('ask')} />
        <div className="page-body">
          <div className="card empty-workspace-card">
            <EmptyState
              icon={<MessagesSquare size={24} />}
              title="还没有聊天记录"
              description={`从本机微信直接读取，或导入 QQ、微信等工具导出的聊天记录，就可以按聊天对象整理上下文、生成总结和工作进展。也可以先导入示例数据，看看界面和功能。`}
              action={
                <div className="import-card-actions">
                  <button className="btn primary" onClick={openWechatImport} disabled={importing}>
                    {importing ? <span className="spinner" /> : <MessageSquareText size={15} />} {importing ? '正在读取…' : '从本机微信读取'}
                  </button>
                  <button className="btn secondary" onClick={openBatchImport} disabled={importing}>
                    {importing ? <span className="spinner" /> : <Upload size={15} />} {importing ? '正在读取…' : '批量导入'}
                  </button>
                  <button className="btn secondary" onClick={openImport} disabled={importing}><Upload size={15} /> 选择文件</button>
                  <button
                    className="btn secondary"
                    disabled={importing}
                    onClick={async () => {
                      if (workspace.tasks.length || workspace.questions.length) { navigate('settings'); return; }
                      await window.shiyu.resetDemo();
                      await refresh();
                      toast('已导入示例数据。', 'success');
                      navigate('dashboard');
                    }}
                  >
                    <Sparkles size={15} /> {workspace.tasks.length || workspace.questions.length ? '到设置中导入示例' : '导入示例数据'}
                  </button>
                </div>
              }
            />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{greeting}，{workspace.selfName}</h1>
          <p className="page-sub">{dateLabel}</p>
        </div>
        <div className="page-actions">
          <button className="btn secondary batch-entry-btn" onClick={openBatchSummary} title="一次勾选多个聊天，分别生成聊天总结、人物画像、记忆导图或全局自我画像">
            {batchJob?.status === 'running' ? <span className="spinner" /> : <Sparkles size={15} />}
            {batchJob?.status === 'running' ? '批量总结中 ' + batchJob.completed + '/' + batchJob.total : '批量 AI 总结'}
          </button>
          <button className="btn primary" onClick={generateToday} disabled={busy}>
            {busy ? <span className="spinner" /> : todayReport ? <Sparkles size={15} /> : <Plus size={15} />}
            {busy ? '正在整理…' : todayReport ? '更新今日简报' : '生成今日简报'}
          </button>
        </div>
      </div>

      <div className="page-body">
        <section className="stat-strip">
          <div className="stat-card accent">
            <div className="stat-top">
              <span>今日消息</span>
              <span className="stat-icon"><MessageSquareText size={16} /></span>
            </div>
            <div className="stat-value-row">
              <strong>{todayMsgs.length}</strong>
              <span className="stat-unit">条</span>
              <span className={cx('stat-delta', todayMsgs.length >= yesterdayMsgs.length ? 'positive' : 'negative')}>
                {pctChange(todayMsgs.length, yesterdayMsgs.length)}
              </span>
            </div>
            <div className="stat-foot-simple">昨日 {yesterdayMsgs.length} 条</div>
          </div>
          <div className="stat-card">
            <div className="stat-top">
              <span>活跃聊天</span>
              <span className="stat-icon"><MessagesSquare size={16} /></span>
            </div>
            <div className="stat-value-row">
              <strong>{activeChats}</strong>
              <span className="stat-unit">/ {workspace.chats.length}</span>
            </div>
            <div className="stat-foot-simple">{workspace.chats.length - activeChats} 个聊天今天没有新消息</div>
          </div>
          <div className="stat-card">
            <div className="stat-top">
              <span>待办事项</span>
              <span className="stat-icon"><ListChecks size={16} /></span>
            </div>
            <div className="stat-value-row">
              <strong>{activeTasks.length}</strong>
              <span className="stat-unit">项</span>
              {blockedTasks > 0 && <span className="stat-delta negative"><CircleAlert size={11} /> {blockedTasks} 项阻塞</span>}
            </div>
            <div className="stat-foot-simple">{activeTasks.filter((t) => deadline(t) === 'today').length} 项今天到期 · <button className="text-btn inline-text" onClick={() => navigate('work')}>查看全部</button></div>
          </div>
          <div className="stat-card">
            <div className="stat-top">
              <span>情绪温度</span>
              <span className="stat-icon"><HeartPulse size={16} /></span>
            </div>
            <div className="stat-value-row">
              <strong>{temperature}</strong>
              <span className="stat-unit">/ 100</span>
              <span className={cx('stat-delta', tempDelta >= 0 ? 'positive' : 'negative')}>
                {tempDelta >= 0 ? '+' : ''}{tempDelta}
              </span>
            </div>
            <div className="stat-foot-simple">{todayReport?.sentiment.toneLabel || '平稳务实'} · 较昨日</div>
          </div>
        </section>

        <section className="dashboard-main-grid">
          <article className="card brief-card">
            {todayReport ? (
              <>
                <div className="brief-accent" />
                <div className="brief-topline">
                  <div className="brief-label"><span className="eyebrow-dot" /> 今日简报</div>
              <EngineBadge engine={todayReport.engine} model={todayReport.model} provider={app.settings.provider} />
                </div>
                <h2 className="brief-headline">{todayReport.headline}</h2>
                <p className="brief-overview">{todayReport.overview}</p>
                <div className="brief-takeaway">
                  <span className="takeaway-icon"><Sparkles size={15} /></span>
                  <strong>{todayReport.keyTakeaway}</strong>
                </div>
                <div className="brief-footer">
                  <div className="brief-meta">
                    <span>{todayReport.messageCount} 条消息</span>
                    <i />
                    <span>更新于 {new Date(todayReport.generatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                  </div>
                  <button className="btn primary small" onClick={openReport}>查看完整总结 <ArrowRight size={14} /></button>
                </div>
              </>
            ) : (
              <EmptyState
                icon={<Sparkles size={22} />}
                title={todayMsgs.length > 0 ? '今天还没有生成总结' : '今天还没有新消息'}
                description={todayMsgs.length > 0 ? '点击下方按钮，按聊天对象整理今天的要点和工作进展。' : '可以到「周期总结」查看昨天或本周的总结。'}
                action={todayMsgs.length > 0
                  ? <button className="btn primary" onClick={generateToday} disabled={busy}>{busy ? '正在整理…' : '生成今日简报'}</button>
                  : <button className="btn secondary" onClick={() => { setReportPreset({ periodType: 'week', scopeKey: 'all', nonce: Date.now() }); navigate('reports'); }}>打开周期总结</button>}
              />
            )}
          </article>

          <article className="card chart-card">
            <div className="card-head">
              <div>
                <h3>近 7 天消息数量</h3>
              </div>
              <div className="chart-summary">
                <strong>{sevenDays.reduce((s, d) => s + d.count, 0)}</strong>
                <span>共 7 天</span>
              </div>
            </div>
            <VolumeAreaChart data={sevenDays} height={214} />
          </article>
        </section>

        <section className="dashboard-bottom-grid">
          <article className="card points-panel">
            <div className="card-head">
              <div>
                <h3>今天的要点</h3>
              </div>
              <button className="text-btn" onClick={openReport}>查看完整总结 <ArrowRight size={13} /></button>
            </div>
            {todayReport && todayReport.keyPoints.length > 0 ? (
              <div className="dashboard-point-list">
                {todayReport.keyPoints.slice(0, 4).map((point) => (
                  <button key={point.id} type="button" className="dashboard-point-row" onClick={() => point.evidenceIds[0] && openEvidence(point.evidenceIds[0])}>
                    <span className={cx('category-pill', `cat-${point.category}`)}>{point.category}</span>
                    <strong>{point.title.replace(/^[^：:]{1,6}[：:]/, '')}</strong>
                    <ArrowRight size={13} />
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState compact icon={<Sparkles size={18} />} title="生成总结后，这里会显示今天的要点" />
            )}
          </article>

          <article className="card followup-panel">
            <div className="card-head">
              <div>
                <h3>接下来要做</h3>
              </div>
                <button className="text-btn" onClick={() => navigate('work')}>查看全部 <ArrowRight size={13} /></button>
            </div>
            <div className="followup-list">
              {activeTasks.slice(0, 3).map((task) => (
                <button
                  type="button"
                  className="followup-row"
                  key={task.id}
                  onClick={() => task.chatId && navigate('chats', { chatId: task.chatId, focusMessageId: task.sourceMessageIds[0] })}
                >
                  <span className={cx('followup-marker', `marker-${task.status}`)}>
                    {task.status === 'blocked' ? '!' : task.status === 'doing' ? '·' : '○'}
                  </span>
                  <span className="followup-main">
                    <strong>{task.title}</strong>
                    <span className="followup-meta">
                      {task.owner || '待认领'} {task.dueLabel ? `· ${task.dueLabel}` : ''} {task.chatId ? `· ${workspace.chats.find((c) => c.id === task.chatId)?.name || ''}` : ''}
                    </span>
                  </span>
                  <StatusPill status={task.status} />
                </button>
              ))}
              {activeTasks.length === 0 && <EmptyState compact icon={<CheckCircle2 size={18} />} title="暂时没有需要跟进的待办" description={workspace.tasks.some((t) => t.status !== 'done') ? '很久以前的自动待办已隐藏，可以在「待办」页查看或清理。' : undefined} />}
            </div>
          </article>
        </section>
      </div>
    </>
  );
}

function PageHead({ dateLabel, onAsk }: { dateLabel: string; onAsk: () => void }) {
  return (
    <div className="page-head">
      <div>
        <h1>今天</h1>
        <p className="page-sub">{dateLabel}</p>
      </div>
      <div className="page-actions">
        <button className="btn secondary" onClick={onAsk}><Sparkles size={15} /> 向聊天提问</button>
      </div>
    </div>
  );
}
