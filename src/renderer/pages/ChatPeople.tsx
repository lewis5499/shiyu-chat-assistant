import { useMemo, useState } from 'react';
import { ArrowUpRight, BookOpen, Brain, ChevronRight, Clock3, MessageSquareQuote, PencilLine, Sparkles, UserRound, UsersRound } from 'lucide-react';
import { chatSpeakers, describePerson, facetKeys, facets, samePerson, type Facet, type PersonDeepProfile, type PersonDeepSection, type PersonPortrait, type PortraitAction } from '../../shared/people';
import { formatFullDateTime, toDateKey } from '../../shared/periods';
import type { Chat, Message } from '../../shared/types';
import { useApp } from '../context';
import { Modal } from '../components';
import { PersonPersonalityModal } from './PersonPersonalityModal';
import './people.css';

const empty: Message[] = [];
const number = (n: number) => n.toLocaleString('zh-CN');
const short = (s: string, limit = 90) => s.length > limit ? s.slice(0, limit) + '…' : s;
const hour = (n: number) => String(n).padStart(2, '0') + ':00';
function collectEvidenceIds(value: unknown, out: Set<string>, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 7) return;
  if (Array.isArray(value)) { for (const item of value) collectEvidenceIds(item, out, depth + 1); return; }
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.evidenceIds)) for (const id of record.evidenceIds) if (typeof id === 'string') out.add(id);
  for (const [key, item] of Object.entries(record)) if (key !== 'evidenceIds') collectEvidenceIds(item, out, depth + 1);
}

export function usePeople(chat: Chat | undefined, messages: Message[], docs: PersonPortrait[] | undefined) {
  const [chosen, select] = useState<{ chatId: string; id: string }>();
  const [showSelf, setSelf] = useState(false);
  const chatId = chat?.id || '';
  const { groups, peers } = useMemo(() => chatSpeakers(messages, chatId), [messages, chatId]);
  const peer = peers.find(v => chosen?.chatId === chatId && chosen.id === v.id) || peers[0];
  const end = messages.at(-1)?.timestamp || 0;
  const mine = groups.get(null) || empty, theirs = peer ? groups.get(peer.id)! : empty;
  const meInfo = useMemo(() => describePerson(mine, end), [mine, end]);
  const otherInfo = useMemo(() => describePerson(theirs, end), [theirs, end]);
  const me = { name: '你', rows: mine, info: meInfo, id: null, doc: docs?.find(p => samePerson(p, {chatId, memberId: null})) };
  const other = { name: peer?.name || chat?.name || '对方', rows: theirs, info: otherInfo, id: peer?.id,
    doc: peer ? docs?.find(p => samePerson(p, {chatId, memberId: peer.id})) : undefined };
  const memberSelect = peers.length > 1 || (chat?.kind === 'group' && peer) ? (
    <select className="person-select" aria-label="选择画像成员" value={peer?.id || ''}
      onChange={e => { select({ chatId, id: e.target.value }); setSelf(false); }}>
      {peers.map((v,i) => <option key={v.id} value={v.id}>{i + 1}. {v.name} · {number(v.count)} 条</option>)}
    </select>
  ) : null;
  return { chatId, me, other, memberSelect, showSelf, setSelf, end,
    start: messages[0]?.timestamp || 0, active: showSelf || !peer ? me : other };
}

type People = ReturnType<typeof usePeople>;
type View = People['active'];

function summaryLines(person: View) {
  const {info, doc} = person;
  const latest = facetKeys.flatMap(facet => {
    const m = info.hits[facet].at(-1);
    return m ? [{ m, facet }] : [];
  }).sort((a,b) => b.m.timestamp - a.m.timestamp);
  const snippets: { label: string; text: string; id: string }[] = [];
  for (const item of doc?.analysis?.items || []) {
    if (!snippets.some(s => s.label === facets[item.facet])) snippets.push({ label: facets[item.facet], text: item.title, id: item.evidenceIds[0] });
  }
  for (const {m, facet} of latest) {
    if (!snippets.some(s => s.id === m.id || s.text === m.text)) snippets.push({ label: facets[facet], text: m.text, id: m.id });
  }
  return snippets.slice(0, 3);
}

export function PersonPreview({ people, self, open }: { people: People; self: boolean; open: () => void }) {
  const { openEvidence } = useApp();
  const person = self ? people.me : people.other;
  const { info, doc } = person;
  const lines = summaryLines(person);
  const label = self ? '关于你' : '关于对方';
  return <section className={`inspector-section person-preview ${self ? '' : 'person-peer'}`}>
    <div className="person-row"><h4>{label}</h4>
      <button className="text-btn" aria-label={self ? '查看我的画像' : '查看对方画像'} onClick={() => { people.setSelf(self); open(); }}>详细画像 <ChevronRight size={12}/></button>
    </div>
    {!self && people.memberSelect}
    {!info.total ? <p className="inspector-empty">暂无能确认归属的发言</p> : <>
      <p className="person-byline">{number(info.total)} 条 · 活跃 {number(info.activeDays)} 天{doc?.analysis && (doc.analysis.sourceCount === info.total ? ' · AI 归纳' : ' · 有新记录')}</p>
      {doc?.note && <p className="person-memo">备注 · {short(doc.note, 52)}</p>}
      {lines.map(s => <button className="person-snippet" key={s.label + s.id} onClick={() => openEvidence(s.id)} title="查看原文">
        <b>{s.label.split('与')[0]}</b>{short(s.text, 38)}
      </button>)}
      {!lines.length && <p className="inspector-empty">{info.topics.length ? '提及较多 · ' + info.topics.slice(0,3).map(t => t.label).join('、') : '自述线索较少，可查看沟通统计。'}</p>}
    </>}
  </section>;
}

function Original({ message }: { message: Message }) {
  const { openEvidence } = useApp();
  return <button className="person-quote" onClick={() => openEvidence(message.id)} title="查看原文和上下文">
    <span>{short(message.text.trim(), 130)}</span>
    <time>{formatFullDateTime(message.timestamp)} <ArrowUpRight size={12}/></time>
  </button>;
}

function DetailCard({ facet, view, lookup, deepSection, onDeep }: { facet: Facet; view: View; lookup: Map<string,Message>; deepSection?: PersonDeepSection; onDeep?: () => void }) {
  const { openEvidence } = useApp();
  const matches = view.info.hits[facet];
  const items = view.doc?.analysis?.items.filter(i => i.facet === facet) || [];
  const [limit, setLimit] = useState(2);
  const [oldest, setOldest] = useState(false);
  const visible = oldest ? matches.slice(0,limit) : matches.slice(-limit).reverse();
  return <article className="card person-facet">
    <div className="person-row">
      <h3>{facets[facet]}</h3>
      {matches.length > 1 && <button className="text-btn" onClick={() => setOldest(!oldest)}>{oldest ? '最早在前' : '最近在前'}</button>}
    </div>
    {deepSection && <button type="button" className="person-deep-open" onClick={onDeep}>
      <BookOpen size={14} /> 查看 AI 完整详细版
      <span>{deepSection.points.length} 条 · 全历史档案</span>
      <ChevronRight size={13} />
    </button>}
    {items.map((item,i) => <div className="person-finding" key={i}>
      <strong>{item.title}</strong><p>{item.detail}</p>
      <div className="person-links"><span>AI 归纳</span>
        {item.evidenceIds.map(id => {
          const m = lookup.get(id);
          return m && <button key={id} title={short(m.text)} onClick={() => openEvidence(id)}><MessageSquareQuote size={12}/>{formatFullDateTime(m.timestamp)}</button>;
        })}
      </div>
    </div>)}
    {matches.length > 0 && <div className="person-hits">
      <small>原文线索 · {number(matches.length)} 条</small>
      {visible.map(m => <Original key={m.id} message={m}/>)}
      <div className="person-links">
        {matches.length > limit && <button onClick={() => setLimit(n => n + 6)}>再看 {Math.min(matches.length-limit,6)} 条</button>}
        {limit > 2 && <button onClick={() => setLimit(2)}>收起</button>}
      </div>
    </div>}
  </article>;
}

function DeepEvidence({ ids, lookup }: { ids: string[]; lookup: Map<string, Message> }) {
  const { openEvidence } = useApp();
  return <div className="person-deep-evidence">
    {ids.map((id) => {
      const message = lookup.get(id);
      return <button key={id} type="button" disabled={!message} onClick={() => message && openEvidence(id)} title={message ? short(message.text, 130) : '原消息未在本次视图中加载'}>
        <MessageSquareQuote size={12} />{message ? formatFullDateTime(message.timestamp) : '证据'}
      </button>;
    })}
  </div>;
}

function PersonDeepModal({
  open, facet, deep, lookup, which, infoTotal, onFacet, onClose, onOpenPersonality,
}: {
  open: boolean;
  facet: Facet | null;
  deep: PersonDeepProfile;
  lookup: Map<string, Message>;
  which: string;
  infoTotal: number;
  onFacet: (facet: Facet | null) => void;
  onClose: () => void;
  onOpenPersonality: () => void;
}) {
  const section = facet ? deep.sections.find((item) => item.facet === facet) : null;
  const totalPoints = deep.sections.reduce((sum, item) => sum + item.points.length, 0);
  const footer = <div className="modal-footer-actions">
    {facet && <button className="btn secondary" onClick={() => onFacet(null)}>返回总览</button>}
    <button className="btn primary" onClick={onClose}>关闭</button>
  </div>;
  return <Modal
    open={open}
    width={860}
    title={section ? facets[facet!] : '完整详细档案'}
    subtitle={`${which} · 全历史 · ${formatFullDateTime(deep.generatedAt)} 生成`}
    icon={<BookOpen size={17} />}
    onClose={onClose}
    footer={footer}
  >
    {!section ? <div className="person-deep-document">
      <p className="person-deep-lead">{deep.summary}</p>
      <button type="button" className="person-psy-cta" onClick={onOpenPersonality}>
        <Brain size={19}/>
        <div><b>{deep.personality ? '查看立体人格分析' : 'AI 立体人格分析'}</b>
          <span>荣格八维 · 人本主义需求 · 心理学视角 · 相处指南{deep.personality ? ' · 已生成' : '（再调用一次 AI）'}</span></div>
        <ChevronRight size={16}/>
      </button>
      <div className="person-deep-meta">
        <span><b>{number(deep.sourceCount)}</b> 条成员发言</span>
        <span><b>{number(deep.textCount)}</b> 条可分析文字</span>
        <span><b>{number(deep.sampleCount)}</b> 条全历史原文节选</span>
        <span><b>{number(deep.digestCount)}</b> 版已有总结</span>
        <span><b>{number(totalPoints)}</b> 条详细要点</span>
        {deep.coveredFrom && deep.coveredTo && <span><b>{toDateKey(deep.coveredFrom)} → {toDateKey(deep.coveredTo)}</b></span>}
      </div>
      {deep.carriedFrom && <div className="person-deep-carry"><Clock3 size={14}/> 已承接 {formatFullDateTime(deep.carriedFrom)} 上一版详细档案中未重复的有效要点（标记为「历史延续」）；新证据更新时会保留时间对照。</div>}
      {deep.sourceCount !== infoTotal && <div className="person-deep-carry"><Sparkles size={14}/> 生成后有新消息；可以更新详细档案，当前版本不会自动删除。</div>}
      <p className="person-deep-note">这份详细档案读取整个聊天历史，不是按近期消息重写的短摘要；短画像中的重点仍保留作快速概览。历史总结与长期事实不会被这份档案覆盖。</p>
      {deep.timeline.length > 0 && <section className="person-deep-timeline">
        <h3>全历史时间线</h3>
        {deep.timeline.map((item, index) => <article key={item.period + index}>
          <span>{item.period}</span><p>{item.change}</p><DeepEvidence ids={item.evidenceIds} lookup={lookup}/>
        </article>)}
      </section>}
      <section className="person-deep-index">
        <h3>按维度查看完整细节</h3>
        <div className="person-deep-index-grid">
          {facetKeys.map((key) => {
            const item = deep.sections.find((entry) => entry.facet === key);
            if (!item) return null;
            return <button type="button" key={key} className="person-deep-index-card" onClick={() => onFacet(key)}>
              <strong>{facets[key]}</strong>
              <span>{item.points.length} 条要点 · {short(item.overview, 54)}</span>
              <ChevronRight size={14}/>
            </button>;
          })}
        </div>
      </section>
    </div> : <div className="person-deep-document">
      <p className="person-deep-lead">{section.overview}</p>
      {!section.points.length && <p className="person-muted">现有记录未明确提及这个维度，详细档案没有编造内容。可以多聊一些，或导入更多历史后再更新。</p>}
      <div className="person-deep-points">
        {section.points.map((point, index) => <article className="person-deep-point" key={point.title + index}>
          <div className="person-deep-point-head"><span>{String(index + 1).padStart(2, '0')}</span><h4>{point.title}</h4>{point.carried && <em>历史延续</em>}</div>
          <p>{point.detail}</p>
          <DeepEvidence ids={point.evidenceIds} lookup={lookup}/>
        </article>)}
      </div>
      <div className="person-deep-actions">
        <button type="button" className="btn secondary small" onClick={() => onFacet(null)}>查看其他维度与全历史时间线</button>
      </div>
    </div>}
  </Modal>;
}

export function PortraitPanel({ people }: { people: People }) {
  const { settings, toast, updatePortraits, refresh, navigate, openEvidence, workspace } = useApp();
  const { active, other, me, end, start, chatId } = people;
  const { doc, info, rows, name } = active;
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'note' | 'generate' | 'clear' | 'deep' | null>(null);
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState<Facet | ''>('');
  const [deepView, setDeepView] = useState<{ facet: Facet | null } | null>(null);
  const [pendingDeepFacet, setPendingDeepFacet] = useState<Facet | null>(null);
  const [personalityOpen, setPersonalityOpen] = useState(false);
  const [personalityBusy, setPersonalityBusy] = useState(false);
  const lookup = useMemo(() => {
    const ids = new Set(doc?.analysis?.items.flatMap(v => v.evidenceIds));
    for (const section of doc?.analysis?.deep?.sections || []) for (const point of section.points) for (const id of point.evidenceIds) ids.add(id);
    for (const item of doc?.analysis?.deep?.timeline || []) for (const id of item.evidenceIds) ids.add(id);
    if (doc?.analysis?.deep) collectEvidenceIds(doc.analysis.deep, ids);
    const result = new Map<string, Message>();
    if (ids.size) for (const m of rows) if (ids.has(m.id)) result.set(m.id, m);
    return result;
  }, [rows,doc]);
  const deep = doc?.analysis?.deep;
  const deepDigestCount = workspace.digests.filter((d) => d.chatId === chatId).length;
  const deepDigestLimit = settings.provider === 'ollama' ? 16 : 48;
  const deepSampleLimit = settings.provider === 'ollama' ? 120 : 360;
  const quickSampleLimit = settings.provider === 'ollama' ? 120 : 320;
  const quickTextLimit = settings.provider === 'ollama' ? 180 : 260;
  const quickMaxItems = settings.provider === 'ollama' ? 48 : 60;
  const filled = facetKeys.filter(k => info.hits[k].length || doc?.analysis?.items.some(item => item.facet === k));
  const missing = facetKeys.filter(k => !filled.includes(k));
  const which = active === me ? '你' : name;
  const engine = settings.provider === 'ollama' ? 'Ollama' : 'DeepSeek';
  async function save() {
    if (busy || !dialog || active.id === undefined) return;
    const key = { chatId, memberId: active.id };
    setBusy(true);
    try {
      if (dialog === 'deep') {
        const updated = await window.shiyu.generatePersonDeepProfile(key);
        if (updatePortraits) updatePortraits(updated); else await refresh();
        toast(`${which}的完整详细档案已生成。`, 'success');
        setDialog(null);
        setDeepView({ facet: pendingDeepFacet });
        return;
      }
      const req: PortraitAction = dialog === 'note' ? { ...key, action: 'note', note } : { ...key, action: dialog };
      const updated = await window.shiyu.changePortrait(req);
      if (updatePortraits) updatePortraits(updated); else await refresh();
      toast(`${which}的${dialog === 'note' ? '备注已保存' : dialog === 'clear' ? 'AI 画像已移除' : '画像已更新'}`, 'success');
      setDialog(null);
    } catch (error) { toast((error as Error).message, 'error'); setDialog(null); }
    finally { setBusy(false); }
  }
  function openDeep(facet: Facet | null = null) {
    if (!settings.aiReady) { navigate('settings'); return; }
    if (!doc?.analysis?.items?.length) { toast('请先点击「AI 深入分析」生成基础画像，再生成完整详细档案。', 'info'); return; }
    setPendingDeepFacet(facet);
    setDialog('deep');
  }
  async function generatePersonality() {
    if (personalityBusy || active.id === undefined) return;
    setPersonalityBusy(true);
    try {
      const updated = await window.shiyu.generatePersonPersonality({ chatId, memberId: active.id });
      if (updatePortraits) updatePortraits(updated); else await refresh();
      toast(`${which}的立体人格分析已生成。`, 'success');
    } catch (error) { toast((error as Error).message, 'error'); }
    finally { setPersonalityBusy(false); }
  }
  const stats = [
    [number(info.total), '发言总数'],
    [number(info.activeDays), '活跃天数'],
    [hour(info.peak), `高峰小时 · ${number(info.peakCount)} 条`],
    [info.textCount ? String(info.avgLength) + ' 字' : '—', '平均每条文字'],
    [info.textCount ? Math.round(info.questions / info.textCount * 100) + '%' : '—', '疑问句占文字消息'],
  ];
  return <div className="person-panel">
    <section className="card person-overview">
      <div className="person-row">
        <div className="person-switch">
          <button aria-pressed={active === other} disabled={!other.rows.length} onClick={() => { people.setSelf(false); setFilter(''); }}><UsersRound size={15}/>关于对方</button>
          <button aria-pressed={active === me} onClick={() => { people.setSelf(true); setFilter(''); }}><UserRound size={15}/>关于你</button>
        </div>
        {people.memberSelect}
        <div className="person-tools">
          <button className="btn secondary" disabled={busy || !info.total} onClick={() => { setNote(doc?.note || ''); setDialog('note'); }}><PencilLine size={14}/>个人备注</button>
          {doc?.analysis?.items?.length ? (!deep ? (
            <button className="btn primary person-deep-trigger" disabled={busy} onClick={() => openDeep(null)} title="基于全部历史总结、长期事实与全时段原文节选，生成更详细的独立档案；旧详细要点会承接保留">
              {busy && dialog === 'deep' ? <span className="spinner" /> : <BookOpen size={14}/>} {busy && dialog === 'deep' ? '正在整理完整档案…' : 'AI 完整详细档案（详细版）'}
            </button>
          ) : <>
            <button className="btn secondary person-deep-trigger" disabled={busy} onClick={() => openDeep(null)} title="基于全部历史总结、长期事实与全时段原文节选，更新独立详细档案；旧详细要点会承接保留">
              {busy && dialog === 'deep' ? <span className="spinner" /> : <BookOpen size={14}/>} {busy && dialog === 'deep' ? '正在整理完整档案…' : '更新完整详细档案'}
            </button>
            <button className="btn primary person-psy-trigger" disabled={busy || personalityBusy} onClick={() => setPersonalityOpen(true)} title="基于完整详细档案生成荣格八维、人本主义核心需要、心理学视角与相处指南；每一点都带原文依据与验证问题">
              {personalityBusy ? <span className="spinner" /> : <Brain size={14}/>} {personalityBusy ? '正在分析立体人格…' : deep.personality ? '查看立体人格分析' : 'AI 立体人格分析'}
            </button>
          </>) : null}
          {doc?.analysis?.items?.length ? (
            <button className="btn secondary" disabled={busy || !info.textCount} title="快速短画像：只抽样一部分原文、最多 60 条发现。更全面请用完整详细档案或立体人格分析。" onClick={() => settings.aiReady ? setDialog('generate') : navigate('settings')}>
              <Sparkles size={14}/>{busy && dialog === 'generate' ? '正在快速生成…' : '重新生成快速画像'}
            </button>
          ) : (
            <button className="btn primary" disabled={busy || !info.textCount} onClick={() => settings.aiReady ? setDialog('generate') : navigate('settings')}>
              <Sparkles size={14}/>{busy ? '处理中…' : !settings.aiReady ? '配置 AI 深入分析' : 'AI 深入分析（快速画像）'}</button>
          )}
        </div>
      </div>
      {info.total ? <>
        <div className="person-identity"><h2>{name}</h2>
          <span>本次聊天 · {toDateKey(info.first)} 至 {toDateKey(info.last!)} · {number(info.textCount)} 条文字</span>
        </div>
        <div className="person-stats">{stats.map(([value,label]) => <div key={label}><b>{value}</b><span>{label}</span></div>)}</div>
        {doc?.note && <div className="person-note"><b>我的备注</b>{doc.note}</div>}
        {doc?.analysis && <div className="person-model">
          快速短画像 · {doc.analysis.model || doc.analysis.provider} · {formatFullDateTime(doc.analysis.generatedAt)} · 分析了 {doc.analysis.sampleCount} 条节选
          {doc.analysis.sourceCount !== info.total && <b>已有新消息，建议重新生成</b>}
          <button className="text-btn" disabled={busy} onClick={() => setDialog('clear')}>移除 AI 归纳</button>
        </div>}
        {deep && <div className="person-deep-teaser">
          <div>
            <b><BookOpen size={13}/> 完整详细档案</b>
            <p>{short(deep.summary, 170)}</p>
            <small>{formatFullDateTime(deep.generatedAt)} 生成 · 全历史 {number(deep.textCount)} 条文字发言中取 {number(deep.sampleCount)} 条节选 + {number(deep.digestCount)} 版总结{deep.personality ? ' · 含立体人格分析' : ''}{deep.carriedFrom ? ' · 承接上一版档案' : ''}{deep.sourceCount !== info.total ? ' · 有新消息，可更新' : ''}</small>
          </div>
          <button className="text-btn" onClick={() => setDeepView({ facet: null })}>查看总览 <ChevronRight size={13}/></button>
        </div>}
      </> : <p className="person-muted">没有可确认归属的发言，请先检查导入时的本人标识。</p>}
    </section>
    {!!info.total && <>
      <section className="card person-trend">
        <div className="person-row"><h3>最近 30 天的对话</h3><span>截至 {toDateKey(end)} · 从最近一条聊天消息倒推</span></div>
        <p>本期发言 <b>{number(info.recent)}</b> 条{start < info.recentStart ? <>，前 30 天 <b>{number(info.previous)}</b> 条{start > info.prevStart && '（记录覆盖不完整）'}</> : '，更早的记录不足以比较'}。</p>
        {!!info.topics.length && <>
          <div className="person-topics">{info.topics.map(t => <button key={t.label} title="查看最近一次提及的原文" onClick={() => openEvidence(t.source!.id)}>
            <b>{t.label}</b><span>{number(t.count)} 条</span><small>本期 {t.recent}{start < info.recentStart && ` · 上期 ${t.previous}`}</small>
          </button>)}</div>
          <p className="person-muted">话题按关键词统计，同一条可提到多个话题。点击话题查看最近一次提及。</p>
        </>}
      </section>
      <div className="person-row person-subhead">
        <div><h3>画像细节 <span>{filled.length} / {facetKeys.length} 个维度有线索</span></h3>
          <p>{deep ? '点各维度卡片上的「查看 AI 完整详细版」，可看跨全部历史、带证据的详细档案；短画像仍保留作快速概览。' : '仅看所选成员在这段聊天里的发言。原文线索由本机匹配，AI 归纳也可能有误，点击日期可核对上下文。上方「AI 完整详细档案」可生成更全的长期版本。'}</p></div>
        {filled.length > 1 && <select aria-label="筛选画像维度" className="person-select" value={filter} onChange={e => setFilter(e.target.value as Facet | '')}>
          <option value="">全部维度</option>{filled.map(f => <option key={f} value={f}>{facets[f]}</option>)}
        </select>}
      </div>
      <div className="person-grid">{filled.filter(f => !filter || filter === f || !filled.includes(filter)).map(f => {
        const deepSection = deep?.sections.find((section) => section.facet === f);
        return <DetailCard key={JSON.stringify([active.id,f])} facet={f} view={active} lookup={lookup} deepSection={deepSection} onDeep={() => setDeepView({ facet: f })}/>;
      })}</div>
      {!!missing.length && <p className="person-muted">暂缺明确线索 · {missing.map(k => facets[k]).join('、')}</p>}
    </>}
    <Modal open={!!dialog} title={dialog === 'note' ? '个人备注' : dialog === 'clear' ? '移除 AI 归纳' : dialog === 'deep' ? 'AI 完整详细档案' : '快速短画像 · AI 深入分析'}
      subtitle={dialog === 'deep' ? `全历史详细档案 · ${which}` : dialog === 'generate' ? `快速画像（不是完整档案） · ${which}` : `当前对象 · ${which}`} width={580} onClose={() => { if (!busy) setDialog(null); }}
      footer={<div className="modal-footer-actions">
        {dialog === 'generate' && doc?.analysis?.items?.length ? <button className="btn secondary" disabled={busy} onClick={() => { setDialog(null); if (deep) setPersonalityOpen(true); else openDeep(null); }}>改用{deep ? '立体人格分析' : '完整详细档案'}</button> : null}
        <button className="btn secondary" disabled={busy} onClick={() => setDialog(null)}>取消</button>
        <button className="btn primary" disabled={busy} onClick={save}>{busy ? '处理中…' : dialog === 'note' ? '保存备注' : dialog === 'clear' ? '确认移除' : dialog === 'deep' ? '开始生成完整档案' : '生成快速画像'}</button></div>}>
      {dialog === 'note' ? <div className="person-edit">
        <p>写下更正、补充或提醒。仅保存在当前聊天的这个人名下，重新生成时保留，分析时不会发送。</p>
        <textarea aria-label="画像备注" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} rows={6} placeholder="例如，已取消的安排、需要核实的偏好…"/>
      </div> : dialog === 'clear' ? <p>只移除当前人物的 AI 分析，保留原始消息、本机统计和备注。</p> : dialog === 'deep' ? <div className="person-edit">
        <p>将为「{which}」生成一份跨越全部历史的完整详细档案。会使用：该成员全部 {number(info.total)} 条发言中按全时段分层抽取的最多 {deepSampleLimit} 条原文节选、这个聊天共 {deepDigestCount} 版总结中最近的 {deepDigestLimit} 版、有原文依据的长期事实，以及上一版详细档案。</p>
        <p>重点补充背景、学习/工作、兴趣、边界、作息、目标、承诺、价值观、沟通表达和变化，尽量不漏细节。上一版中未被新证据否定的要点会自动标为「历史延续」保留，不会因为近期消息变多而悄悄消失。</p>
        <p>只发送这个聊天中 {which} 的发言；聊天总结仅用于理解背景，不会把别人的话当成 {which} 的自述。会调用 {engine}，输出较长，可能消耗更多 token；失败不会覆盖已有画像。</p>
        <p>短画像保留作快速概览；完整详细档案单独保存，生成后可在各维度卡片上点开查看。</p>
      </div> :
        <div className="person-edit"><p><b>这是快速短画像，不是完整档案。</b>仅将此人在本次聊天中的最多 {quickSampleLimit} 条文字节选及日期发送至设置中的 {engine} 服务。每条最多 {quickTextLimit} 字，按维度、时间跨度及近况选取；这次最多整理 {quickMaxItems} 条发现。不会发送其他成员的消息或图片附件。</p>
          <p>快速画像适合看完近况后随手更新，不代表全部历史。要更详细、更完整：关闭本窗口后点顶部 <b>「AI 完整详细档案」</b>（十维档案 + 全历史时间线）或 <b>「AI 立体人格分析」</b>（荣格八维 / 人本主义 / 心理学）；也可以点下面「改用…」按钮。它们不会覆盖短画像。</p>
          <p>服务地址 · {settings.provider === 'ollama' ? settings.ollamaBaseUrl : settings.baseUrl}</p>
          <p>{settings.maskBeforeSend ? '已开启敏感信息遮盖，仍可能包含私人信息。' : '未开启敏感信息遮盖。'}请确认你有权处理这些内容。</p></div>}
    </Modal>
    {deep && <PersonDeepModal open={!!deepView} facet={deepView?.facet ?? null} deep={deep} lookup={lookup} which={which} infoTotal={info.total} onFacet={(facet) => setDeepView({ facet })} onClose={() => setDeepView(null)} onOpenPersonality={() => { setDeepView(null); setPersonalityOpen(true); }} />}
    {deep && <PersonPersonalityModal open={personalityOpen} which={which} deep={deep} lookup={lookup} busy={personalityBusy} onGenerate={generatePersonality} onClose={() => setPersonalityOpen(false)} />}
  </div>;
}
