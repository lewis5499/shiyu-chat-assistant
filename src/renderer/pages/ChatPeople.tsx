import { useMemo, useState } from 'react';
import { ArrowUpRight, ChevronRight, MessageSquareQuote, PencilLine, Sparkles, UserRound, UsersRound } from 'lucide-react';
import { chatSpeakers, describePerson, facetKeys, facets, samePerson, type Facet, type PersonPortrait, type PortraitAction } from '../../shared/people';
import { formatFullDateTime, toDateKey } from '../../shared/periods';
import type { Chat, Message } from '../../shared/types';
import { useApp } from '../context';
import { Modal } from '../components';
import './people.css';

const empty: Message[] = [];
const number = (n: number) => n.toLocaleString('zh-CN');
const short = (s: string, limit = 90) => s.length > limit ? s.slice(0, limit) + '…' : s;
const hour = (n: number) => String(n).padStart(2, '0') + ':00';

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

function DetailCard({ facet, view, lookup }: { facet: Facet; view: View; lookup: Map<string,Message> }) {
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

export function PortraitPanel({ people }: { people: People }) {
  const { settings, toast, updatePortraits, refresh, navigate, openEvidence } = useApp();
  const { active, other, me, end, start, chatId } = people;
  const { doc, info, rows, name } = active;
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'note' | 'generate' | 'clear' | null>(null);
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState<Facet | ''>('');
  const lookup = useMemo(() => {
    const ids = new Set(doc?.analysis?.items.flatMap(v => v.evidenceIds));
    const result = new Map<string, Message>();
    if (ids.size) for (const m of rows) if (ids.has(m.id)) result.set(m.id, m);
    return result;
  }, [rows,doc]);
  const filled = facetKeys.filter(k => info.hits[k].length || doc?.analysis?.items.some(item => item.facet === k));
  const missing = facetKeys.filter(k => !filled.includes(k));
  const which = active === me ? '你' : name;
  const engine = settings.provider === 'ollama' ? 'Ollama' : 'DeepSeek';
  async function save() {
    if (busy || !dialog || active.id === undefined) return;
    const key = { chatId, memberId: active.id };
    const req: PortraitAction = dialog === 'note' ? { ...key, action: 'note', note } : { ...key, action: dialog };
    setBusy(true);
    try {
      const updated = await window.shiyu.changePortrait(req);
      if (updatePortraits) updatePortraits(updated); else await refresh();
      toast(`${which}的${dialog === 'note' ? '备注已保存' : dialog === 'clear' ? 'AI 画像已移除' : '画像已更新'}`, 'success');
      setDialog(null);
    } catch (error) { toast((error as Error).message, 'error'); setDialog(null); }
    finally { setBusy(false); }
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
          <button className="btn primary" disabled={busy || !info.textCount} onClick={() => settings.aiReady ? setDialog('generate') : navigate('settings')}>
            <Sparkles size={14}/>{busy ? '处理中…' : !settings.aiReady ? '配置 AI 深入分析' : doc?.analysis ? '重新生成画像' : 'AI 深入分析'}</button>
        </div>
      </div>
      {info.total ? <>
        <div className="person-identity"><h2>{name}</h2>
          <span>本次聊天 · {toDateKey(info.first)} 至 {toDateKey(info.last!)} · {number(info.textCount)} 条文字</span>
        </div>
        <div className="person-stats">{stats.map(([value,label]) => <div key={label}><b>{value}</b><span>{label}</span></div>)}</div>
        {doc?.note && <div className="person-note"><b>我的备注</b>{doc.note}</div>}
        {doc?.analysis && <div className="person-model">
          {doc.analysis.model || doc.analysis.provider} · {formatFullDateTime(doc.analysis.generatedAt)} · 分析了 {doc.analysis.sampleCount} 条节选
          {doc.analysis.sourceCount !== info.total && <b>已有新消息，建议重新生成</b>}
          <button className="text-btn" disabled={busy} onClick={() => setDialog('clear')}>移除 AI 归纳</button>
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
          <p>仅看所选成员在这段聊天里的发言。原文线索由本机匹配，AI 归纳也可能有误，点击日期可核对上下文。</p></div>
        {filled.length > 1 && <select aria-label="筛选画像维度" className="person-select" value={filter} onChange={e => setFilter(e.target.value as Facet | '')}>
          <option value="">全部维度</option>{filled.map(f => <option key={f} value={f}>{facets[f]}</option>)}
        </select>}
      </div>
      <div className="person-grid">{filled.filter(f => !filter || filter === f || !filled.includes(filter)).map(f =>
        <DetailCard key={JSON.stringify([active.id,f])} facet={f} view={active} lookup={lookup}/>)}</div>
      {!!missing.length && <p className="person-muted">暂缺明确线索 · {missing.map(k => facets[k]).join('、')}</p>}
    </>}
    <Modal open={!!dialog} title={dialog === 'note' ? '个人备注' : dialog === 'clear' ? '移除 AI 归纳' : 'AI 深入分析'}
      subtitle={`当前对象 · ${which}`} width={500} onClose={() => { if (!busy) setDialog(null); }}
      footer={<div className="modal-footer-actions"><button className="btn secondary" disabled={busy} onClick={() => setDialog(null)}>取消</button>
        <button className="btn primary" disabled={busy} onClick={save}>{busy ? '处理中…' : dialog === 'note' ? '保存备注' : dialog === 'clear' ? '确认移除' : '开始分析'}</button></div>}>
      {dialog === 'note' ? <div className="person-edit">
        <p>写下更正、补充或提醒。仅保存在当前聊天的这个人名下，重新生成时保留，分析时不会发送。</p>
        <textarea aria-label="画像备注" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} rows={6} placeholder="例如，已取消的安排、需要核实的偏好…"/>
      </div> : dialog === 'clear' ? <p>只移除当前人物的 AI 分析，保留原始消息、本机统计和备注。</p> :
        <div className="person-edit"><p>仅将此人在本次聊天中的最多 120 条文字节选及日期发送至设置中的 {engine} 服务。每条最多 150 字，按维度、时间跨度及近况选取。不会发送其他成员的消息或图片附件。</p>
          <p>服务地址 · {settings.provider === 'ollama' ? settings.ollamaBaseUrl : settings.baseUrl}</p>
          <p>{settings.maskBeforeSend ? '已开启敏感信息遮盖，仍可能包含私人信息。' : '未开启敏感信息遮盖。'}请确认你有权处理这些内容。</p></div>}
    </Modal>
  </div>;
}
