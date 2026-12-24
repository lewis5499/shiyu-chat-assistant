import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BrainCircuit,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock3,
  Copy,
  Download,
  FileText,
  Layers,
  Minus,
  PieChart as PieIcon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wand2,
} from 'lucide-react';
import { useApp } from '../context';
import { DateField, SelectMenu } from '../controls';
import {
  EmptyState,
  EngineBadge,
  HighlightCard,
  KeyPointCard,
  ProgressRow,
  Sparkline,
  Modal,
  cx,
} from '../components';
import { SentimentBars, TempMiniArea, TopicDonut, VolumeAreaChart } from '../charts';
import {
  PERIOD_TYPES,
  findReport,
  formatDateTime,
  formatShortMonthDay,
  previousPeriod,
  resolvePeriod,
  resolveScope,
  scopeOptions,
  shiftPeriod,
  toDateKey,
} from '../../shared/periods';
import { reportDeltaMessages } from '../../shared/coverage';
import type { KeyPoint, PeriodType, Report } from '../../shared/types';
import { reportToMarkdown } from '../../shared/reportFormat';

function aggregateByMonth(daily: { date: string; value: number; volume: number }[]) {
  const map = new Map<string, { value: number[]; volume: number }>();
  for (const d of daily) {
    const key = d.date.slice(0, 7);
    const item = map.get(key) || { value: [], volume: 0 };
    item.value.push(d.value);
    item.volume += d.volume;
    map.set(key, item);
  }
  return [...map.entries()].map(([key, v]) => {
    const [y, m] = key.split('-');
    return {
      date: `${key}-01`,
      label: `${Number(m)}月`,
      value: Math.round(v.value.reduce((s, x) => s + x, 0) / Math.max(1, v.value.length)),
      volume: v.volume,
    };
  });
}

function aggregateVolume(daily: { date: string; volume: number }[]) {
  if (daily.length <= 45) {
    return daily.map((d) => ({
      date: d.date,
      label: formatShortMonthDay(new Date(`${d.date}T00:00:00`).getTime()),
      fullLabel: d.date,
      count: d.volume,
    }));
  }
  const grouped = new Map<string, { count: number; date: string }>();
  for (const d of daily) {
    const key = d.date.slice(0, 7);
    const cur = grouped.get(key) || { count: 0, date: d.date };
    cur.count += d.volume;
    grouped.set(key, cur);
  }
  return [...grouped.entries()].map(([key, v]) => ({
    date: `${key}-01`,
    label: `${Number(key.slice(5, 7))}月`,
    fullLabel: key,
    count: v.count,
  }));
}

const DIRECTION_META = {
  up: { label: '变多', icon: ArrowUpRight, className: 'trend-up' },
  down: { label: '变少', icon: ArrowDownRight, className: 'trend-down' },
  stable: { label: '持平', icon: Minus, className: 'trend-stable' },
} as const;

export default function Reports() {
  const app = useApp();
  const { workspace, settings, refresh, toast, reportPreset, setReportPreset, openEvidence, navigate, openBatchSummary } = app;
  const todayKey = toDateKey(Date.now());
  const [type, setType] = useState<PeriodType>(reportPreset?.periodType || 'day');
  const [anchorDate, setAnchorDate] = useState(reportPreset?.anchorDate || todayKey);
  const [customStart, setCustomStart] = useState(reportPreset?.customStart || toDateKey(Date.now() - 14 * 86400000));
  const [customEnd, setCustomEnd] = useState(reportPreset?.customEnd || todayKey);
  const [scopeKey, setScopeKey] = useState(reportPreset?.scopeKey || 'all');
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState('');
  const [showAllProgress, setShowAllProgress] = useState(false);
  const [detailPoint, setDetailPoint] = useState<KeyPoint | null>(null);

  useEffect(() => {
    if (!reportPreset) return;
    setType(reportPreset.periodType);
    if (reportPreset.anchorDate) setAnchorDate(reportPreset.anchorDate);
    if (reportPreset.customStart) setCustomStart(reportPreset.customStart);
    if (reportPreset.customEnd) setCustomEnd(reportPreset.customEnd);
    if (reportPreset.scopeKey) setScopeKey(reportPreset.scopeKey);
    setLastError('');
  }, [reportPreset?.nonce]);

  const scopes = useMemo(() => scopeOptions(workspace.chats), [workspace.chats]);
  useEffect(() => {
    if (!scopes.some((s) => s.key === scopeKey)) setScopeKey('all');
  }, [scopes, scopeKey]);

  const period = useMemo(
    () => resolvePeriod(type, { anchorDate, customStart, customEnd }),
    [type, anchorDate, customStart, customEnd],
  );
  const report = findReport(workspace.reports, period.key, scopeKey);
  useEffect(() => {
    setShowAllProgress(false);
  }, [report?.id, period.key, scopeKey]);
  const activeScope = resolveScope(scopeKey, workspace.chats);
  const chatIds = activeScope.chatIds === null ? workspace.chats.map((c) => c.id) : activeScope.chatIds;
  const scopeMessages = useMemo(
    () => workspace.messages.filter(
      (m) => chatIds.includes(m.chatId) && m.timestamp >= period.start && m.timestamp < period.end && m.type !== 'system',
    ),
    [workspace.messages, period.start, period.end, chatIds.join('|')],
  );
  const freshCount = report ? reportDeltaMessages(scopeMessages, report).length : 0;
  const prev = previousPeriod(period);
  const prevMessagesCount = workspace.messages.filter(
    (m) => chatIds.includes(m.chatId) && m.timestamp >= prev.start && m.timestamp < prev.end,
  ).length;
  const aiAvailable = settings.aiReady;
  const sameEngine = report && ((aiAvailable && report.engine === 'deepseek') || (!aiAvailable && report.engine === 'local'));
  const isUpToDate = !!report && freshCount === 0 && sameEngine;
  const needsRewrite = !!report && aiAvailable && report.engine === 'local';
  const canGenerate = scopeMessages.length > 0 && !busy && !isUpToDate;

  function shift(delta: number) {
    const next = shiftPeriod(period, delta);
    if (next.anchorDate) setAnchorDate(next.anchorDate);
    if (next.customStart) setCustomStart(next.customStart);
    if (next.customEnd) setCustomEnd(next.customEnd);
    setLastError('');
  }

  function chooseType(nextType: PeriodType) {
    setType(nextType);
    setLastError('');
    if (nextType === 'custom') {
      setCustomStart(period.start ? toDateKey(period.start) : toDateKey(Date.now() - 14 * 86400000));
      setCustomEnd(toDateKey(Date.now()));
    }
  }

  async function generate() {
    if (!canGenerate) return;
    setBusy(true);
    setLastError('');
    try {
      const res = await window.shiyu.generateSummary({
        periodType: type,
        anchorDate,
        customStart,
        customEnd,
        scopeKey,
        force: needsRewrite,
      });
      await refresh();
      if (res.reused) toast('这份总结已经是最新的，没有新消息需要补充。', 'info');
      else if (report?.id && report.id !== res.report.id && res.report.version > 1) {
        toast(`总结已更新，新加入了 ${res.report.deltaCount} 条消息，当前是第 ${res.report.version} 版。`, 'success');
      } else {
        toast(`${PERIOD_TYPES.find((p) => p.value === type)?.label || '总结'}已生成，共整理 ${res.report.messageCount} 条消息，使用${res.report.engine === 'deepseek' ? (app.settings.provider === 'ollama' ? ' 本机 Ollama' : ' DeepSeek') : '本地分析'}。`, 'success');
      }
    } catch (error) {
      const message = (error as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      setLastError(message);
      toast(`生成总结没有成功：${message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  const defaultButtonLabel = busy
    ? aiAvailable ? 'AI 正在整理…' : '正在整理消息…'
    : needsRewrite
      ? '用 AI 重新生成'
      : report && freshCount > 0
        ? `${sameEngine ? '更新总结' : '重新生成'}（新增 ${freshCount} 条）`
        : isUpToDate
          ? '已是最新'
    : aiAvailable ? '用 AI 生成总结' : '生成本地总结';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>周期总结</h1>
        </div>
        <div className="page-actions">
          <button className="btn secondary" onClick={openBatchSummary} title="一次勾选多个聊天，分别生成聊天总结、人物画像、记忆导图或全局自我画像">
            <Sparkles size={15} /> 批量 AI 总结
          </button>
          {report && (
            <button
              className="btn secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(reportToMarkdown(report));
                toast('总结全文已复制到剪贴板。', 'success');
              }}
            >
              <Copy size={14} /> 复制全文
            </button>
          )}
          <button className="btn primary" onClick={generate} disabled={!canGenerate}>
            {busy ? <span className="spinner" /> : isUpToDate ? <Check size={15} /> : <Sparkles size={15} />}
            {defaultButtonLabel}
          </button>
        </div>
      </div>

      <div className="page-body">
        <div className="report-toolbar card">
          <div className="report-toolbar-left">
            <div className="period-tabs segmented">
              {PERIOD_TYPES.map((p) => (
                <button key={p.value} className={type === p.value ? 'active' : ''} onClick={() => chooseType(p.value)}>
                  {p.label}
                </button>
              ))}
            </div>
            <div className="period-stepper">
              <button className="icon-btn border" onClick={() => shift(-1)} aria-label="上一周期"><ChevronLeft size={16} /></button>
              <div className="period-current">
                {type === 'custom' ? (
                  <><CalendarDays size={14} /><div className="period-current-text"><strong>{period.label}</strong></div></>
                ) : (
                  <DateField
                    className="period-date-trigger"
                    ariaLabel="选择日期"
                    value={anchorDate}
                    onChange={setAnchorDate}
                  />
                )}
              </div>
              <button className="icon-btn border" onClick={() => shift(1)} aria-label="下一周期"><ChevronRight size={16} /></button>
            </div>
          </div>
          <div className="report-toolbar-right">
            {type === 'custom' ? (
              <div className="date-range-pair">
                <label><span>开始日期</span><DateField value={customStart} max={customEnd} ariaLabel="开始日期" onChange={setCustomStart} /></label>
                <span className="dash">—</span>
                <label><span>结束日期</span><DateField value={customEnd} min={customStart} ariaLabel="结束日期" onChange={setCustomEnd} /></label>
              </div>
            ) : null}
            <div className="select-wrap">
              <span>聊天范围</span>
              <SelectMenu value={scopeKey} options={scopes.map((s) => ({ value: s.key, label: s.label }))} ariaLabel="聊天范围" onChange={setScopeKey} />
            </div>
          </div>
        </div>

        {lastError && (
          <div className="inline-alert error">
            <AlertTriangle size={15} />
            <div><strong>这次没有生成成功</strong><span>{lastError}</span></div>
            <button className="text-btn" onClick={generate}>重试</button>
          </div>
        )}

        {!report && !busy && (
          <div className="card report-empty-card">
            <div className="report-empty-orbit">
              <div className="report-empty-icon"><Sparkles size={24} /></div>
            </div>
            <h2>{scopeMessages.length > 0 ? '还没有生成这段时间的总结' : '这段时间没有聊天记录'}</h2>
            <p>
              {scopeMessages.length > 0
                ? `${period.label}，${activeScope.label}，共 ${scopeMessages.length} 条消息。${prevMessagesCount > 0 ? `上期有 ${prevMessagesCount} 条消息。` : '第一次生成会查看所选范围内的全部历史消息。'}`
                : workspace.messages.length === 0
                  ? '还没有聊天记录。先导入聊天记录，再回来生成总结。'
                  : '可以换一个时间段，或者调整聊天范围。'}
            </p>
            {scopeMessages.length > 0 && (
              <div className="report-empty-actions">
                <button className="btn primary" onClick={generate}>
              <Sparkles size={15} /> {aiAvailable ? '用 AI 生成这份总结' : '生成本地总结'}
                </button>
              </div>
            )}
            {scopeMessages.length === 0 && workspace.messages.length === 0 && (
              <div className="report-empty-actions">
                <button className="btn primary" onClick={() => navigate('export')}>去导入聊天记录 <ArrowRight size={14} /></button>
              </div>
            )}
            <div className="report-empty-stats">
              <div><span>消息</span><strong>{scopeMessages.length}</strong></div>
              <div><span>聊天数</span><strong>{new Set(scopeMessages.map((m) => m.chatId)).size}</strong></div>
              <div><span>上期消息数</span><strong>{prevMessagesCount}</strong></div>
            </div>
          </div>
        )}

        {report && (
          <>
            {freshCount > 0 && (
              <div className="inline-alert info">
                <RefreshCw size={14} />
                <div>
                  <strong>生成之后，又新增了 {freshCount} 条消息</strong>
                </div>
                <button className="text-btn" onClick={generate} disabled={busy}>更新总结 <ArrowRight size={13} /></button>
              </div>
            )}
            <div className={cx('report-layout', busy && 'is-generating')}>
              <div className="report-main">
                <ReportSummary report={report} periodLabel={period.label} />
                <section className="card report-section">
                  <SectionHead
                    icon={<Layers size={16} />}
                    title="工作进展"
                    right={
                      <div className="status-counts">
                        {(['done', 'doing', 'blocked', 'todo'] as const).map((s) => (
                            <span key={s} className={`status-count status-count-${s}`}>{ { done: '已完成', doing: '进行中', blocked: '遇到阻碍', todo: '待处理' }[s] } {report.progress.filter((p) => p.status === s).length}</span>
                        ))}
                      </div>
                    }
                  />
                  {report.progress.length > 0 ? (
                    <>
                      <div className="progress-list">
                        {(showAllProgress ? report.progress : report.progress.slice(0, 5)).map((p) => <ProgressRow key={p.id} item={p} />)}
                      </div>
                      {report.progress.length > 5 && (
                        <button className="expand-row-btn" onClick={() => setShowAllProgress((v) => !v)}>
                          {showAllProgress ? '收起，只显示前 5 项' : `展开其余 ${report.progress.length - 5} 项`}
                        </button>
                      )}
                    </>
                  ) : (
                    <EmptyState compact icon={<Layers size={19} />} title="这段时间没有识别到明确的工作事项" />
                  )}
                </section>

                <section className="card report-section">
                  <SectionHead icon={<CircleDot size={16} />} title="要点" right={<span className="count-meta">{report.keyPoints.length} 条</span>} />
                  {report.keyPoints.length > 0 ? (
                    <div className="report-keypoints">
                      {report.keyPoints.map((k) => <KeyPointCard key={k.id} point={k} onOpen={() => setDetailPoint(k)} />)}
                    </div>
                  ) : (
                    <EmptyState compact icon={<CircleDot size={19} />} title="还没有提炼出要点" />
                  )}
                </section>

                <div className="report-two-col">
                  <section className="card report-section">
                    <SectionHead icon={<Sparkles size={16} />} title="与上期相比的新变化" />
                    <ul className="insight-list new-list">
                      {report.newContent.map((n, i) => (
                        <li key={i}><span className="insight-index">{String(i + 1).padStart(2, '0')}</span><span>{n}</span></li>
                      ))}
                    </ul>
                  </section>
                  <section className="card report-section">
                    <SectionHead icon={<AlertTriangle size={16} />} title="需要留意的问题" />
                    {report.risks.length > 0 ? (
                      <ul className="insight-list risk-list">
                        {report.risks.map((r, i) => <li key={i}><span className="risk-mark">!</span><span>{r}</span></li>)}
                      </ul>
                    ) : (
                      <div className="all-clear"><span><Check size={15} /></span><div><strong>这段时间没有发现明显的风险</strong><p>记得留意还没完成的事情和约定时间。</p></div></div>
                    )}
                  </section>
                </div>

                <div className="report-two-col report-analysis-grid">
                  <section className="card report-section trend-section">
                    <SectionHead icon={<TrendingUp size={16} />} title="趋势预测" right={<span className={`trend-risk risk-${report.trend.risk}`}>风险：{ { low: '低', medium: '中', high: '高' }[report.trend.risk] }</span>} />
                    <div className="trend-headline">
                      <span className={`trend-direction ${DIRECTION_META[report.trend.direction].className}`}>
                        {(() => { const Icon = DIRECTION_META[report.trend.direction].icon; return <Icon size={16} />; })()}
                        {DIRECTION_META[report.trend.direction].label}
                      </span>
                      <div className="trend-prediction">
                        <span>{report.trend.nextPeriodLabel}预计</span>
                        <strong>{report.trend.predictedMessages}</strong>
                        <span>条消息</span>
                      </div>
                    </div>
                    {aggregateVolume(report.sentiment.daily).length >= 3 && (
                      <VolumeAreaChart data={aggregateVolume(report.sentiment.daily)} height={150} />
                    )}
                    <p className="trend-forecast-text">{report.trend.forecast}</p>
                  </section>

                  <section className="card report-section sentiment-section">
                    <SectionHead icon={<BrainCircuit size={16} />} title="情绪与沟通" />
                    <div className="sentiment-top">
                      <div className="temp-big">
                        <span>情绪温度</span>
                        <div><strong>{report.sentiment.temperature}</strong><em>/ 100</em></div>
                      <small>{report.sentiment.toneLabel} {report.sentiment.previousTemperature != null ? `· 比上期 ${report.sentiment.temperature - report.sentiment.previousTemperature >= 0 ? '+' : ''}${report.sentiment.temperature - report.sentiment.previousTemperature}` : '· 第一次统计'}</small>
                      </div>
                      <div className="mini-gauges">
                        <div><span>友善程度</span><div className="bar-track"><i className="bar-teal" style={{ width: `${report.sentiment.warmth}%` }} /></div><strong>{report.sentiment.warmth}</strong></div>
                        <div><span>压力程度</span><div className="bar-track"><i className="bar-amber" style={{ width: `${report.sentiment.stress}%` }} /></div><strong>{report.sentiment.stress}</strong></div>
                      </div>
                    </div>
                    <SentimentBars positive={report.sentiment.positive} neutral={report.sentiment.neutral} negative={report.sentiment.negative} />
                    <div className="sentiment-legend">
                      <span><i className="positive" /> 积极 {report.sentiment.positive}%</span>
                      <span><i className="neutral" /> 中性 {report.sentiment.neutral}%</span>
                      <span><i className="negative" /> 消极 {report.sentiment.negative}%</span>
                    </div>
                    <p className="sentiment-note">{report.sentiment.note}</p>
                  </section>
                </div>

                <section className="card report-section content-section">
                  <SectionHead icon={<PieIcon size={16} />} title="话题与关键词" />
                  <div className="content-analysis-grid">
                    <TopicDonut topics={report.topics} height={220} />
                    <div className="keyword-panel">
                      <span className="mini-caption">高频关键词</span>
                      <div className="keyword-cloud">
                        {report.keywords.slice(0, 14).map((k, i) => (
                          <span key={k.word} className={cx('keyword-chip', i < 3 && 'hot')}>{k.word}<em>{k.count}</em></span>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>

                {report.highlights.length > 0 && (
                  <section className="card report-section">
                    <SectionHead icon={<Sparkles size={16} />} title="原话摘录" />
                    <div className="highlight-grid">
                      {report.highlights.slice(0, 2).map((h) => <HighlightCard key={`${h.messageId}-${h.tag}`} item={h} />)}
                    </div>
                  </section>
                )}
              </div>

              <aside className="report-inspector">
                <div className="card inspector-card">
                  <div className="inspector-head"><h3>{report.title}</h3></div>
                  <dl className="inspector-list">
                    <div><dt>时间</dt><dd>{period.shortLabel}</dd></div>
                    <div><dt>聊天范围</dt><dd>{report.chatScopeLabel}</dd></div>
                    <div><dt>版本</dt><dd>v{report.version}</dd></div>
                    <div><dt>消息数</dt><dd>{report.messageCount} 条</dd></div>
                    <div><dt>生成时间</dt><dd>{formatDateTime(report.generatedAt)}</dd></div>
                  </dl>
                  <div className="inspector-actions">
                    <button
                      className="btn secondary wide"
                      onClick={async () => {
                        try {
                          const res = await window.shiyu.exportReport({ reportId: report.id });
                          if (!res.canceled && res.path) toast(`已导出到 ${res.path}`, 'success');
                        } catch (error) {
                          toast(`导出没有成功：${(error as Error).message}`, 'error');
                        }
                      }}
                    >
                      <Download size={14} /> 导出为文件
                    </button>
                  </div>
                </div>

              </aside>
            </div>
          </>
        )}

        {busy && (
          <div className="generating-overlay" role="status" aria-live="polite">
            <div className="generating-card">
              <span className="spinner large" />
              <div>
              <strong>{aiAvailable ? 'AI 正在阅读这些聊天…' : '正在整理这些聊天…'}</strong>
                <span>{period.label}，{activeScope.label}，共 {scopeMessages.length} 条消息</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <Modal
        open={!!detailPoint}
        width={720}
        title={detailPoint?.title || '要点详情'}
        subtitle="要点详情 · 点击原文可核对依据"
        onClose={() => setDetailPoint(null)}
      >
        {detailPoint && (
          <div className="report-detail-point">
            <div className="report-detail-tags">
              <span className={cx('category-pill', `cat-${detailPoint.category}`)}>{detailPoint.category}</span>
              <span className={`importance-label importance-${detailPoint.importance}`}>重要度：{{ high: '高', medium: '中', low: '低' }[detailPoint.importance]}</span>
              {detailPoint.isNew && <span className="new-dot-label">新</span>}
            </div>
            <p className="report-detail-body">{detailPoint.detail}</p>
            <div className="report-detail-evidence">
              <h4>原文依据（{detailPoint.evidenceIds.length} 条）</h4>
              <div>
                {detailPoint.evidenceIds.map((id) => (
                  <button key={id} type="button" className="evidence-chip" onClick={() => { setDetailPoint(null); openEvidence(id); }}>
                    <FileText size={11} /> 查看原文
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function SectionHead({
  icon,
  title,
  caption,
  right,
}: {
  icon: React.ReactNode;
  title: string;
  caption?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="section-head">
      <div className="section-head-title">
        <span className="section-icon">{icon}</span>
        <div>
          <h3>{title}</h3>
          {caption && <p>{caption}</p>}
        </div>
      </div>
      {right && <div className="section-head-right">{right}</div>}
    </div>
  );
}

function ReportSummary({ report, periodLabel }: { report: Report; periodLabel: string }) {
  const { settings } = useApp();
  return (
    <section className="card report-summary-card">
      <div className="report-summary-top">
        <div className="report-summary-label">
          <span className="eyebrow-dot" />
          {report.title}
          <span className="sep">·</span>
          {report.chatScopeLabel}
        </div>
              <EngineBadge engine={report.engine} model={report.model} provider={settings.provider} />
      </div>
      <h2>{report.headline}</h2>
      <p className="report-overview">{report.overview}</p>
      <div className="report-takeaway">
        <span><Sparkles size={16} /></span>
        <strong>{report.keyTakeaway}</strong>
      </div>
      <div className="report-summary-foot">
        <span className="report-period-caption">{report.messageCount} 条消息 · 更新于 {formatDateTime(report.generatedAt)}</span>
      </div>
    </section>
  );
}
