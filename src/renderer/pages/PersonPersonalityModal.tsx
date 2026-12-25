import { useEffect, useState } from 'react';
import { Brain, ChevronRight, HeartHandshake, MessageSquareQuote, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import {
  jungDynamicDefs, jungFunctionDefs, jungFunctionKeys, psychDimensionDefs,
  type PersonDeepProfile, type PersonPersonalityProfile,
} from '../../shared/people';
import { formatFullDateTime } from '../../shared/periods';
import type { Message } from '../../shared/types';
import { Modal } from '../components';
import { useApp } from '../context';

const confidenceLabels: Record<PersonPersonalityProfile['confidence'], string> = {
  high: '证据相对多，仍只是假设',
  medium: '中等把握，建议逐条核对',
  low: '证据较少，先当探索线索',
};

function shortText(text: string, limit = 60) {
  return text.length > limit ? text.slice(0, limit) + '…' : text;
}

function Evidence({ ids, lookup }: { ids: string[]; lookup: Map<string, Message> }) {
  const { openEvidence } = useApp();
  if (!ids.length) return null;
  return <div className="person-deep-evidence">
    {ids.map((id) => {
      const message = lookup.get(id);
      return <button key={id} type="button" disabled={!message} onClick={() => message && openEvidence(id)} title={message ? shortText(message.text, 130) : '原消息未在本次视图中加载'}>
        <MessageSquareQuote size={12} />{message ? formatFullDateTime(message.timestamp) : '原文'}
      </button>;
    })}
  </div>;
}

function confidenceClass(value: PersonPersonalityProfile['confidence']) {
  return value === 'high' ? 'high' : value === 'medium' ? 'medium' : 'low';
}

function levelLabel(strength: number) {
  if (strength >= 4) return '很明显';
  if (strength >= 2) return '较明显';
  if (strength === 1) return '偶尔出现';
  return '证据不足';
}

function JungStrength({ value }: { value: number }) {
  return <span className="person-jung-strength" aria-label={`聊天中显现程度 ${value}/5`}>
    {[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= value ? 'on' : ''}/>)}
    <small>{value}/5 · {levelLabel(value)}</small>
  </span>;
}

export function PersonPersonalityModal({
  open, which, deep, lookup, busy, onGenerate, onClose,
}: {
  open: boolean;
  which: string;
  deep: PersonDeepProfile;
  lookup: Map<string, Message>;
  busy: boolean;
  onGenerate: () => void;
  onClose: () => void;
}) {
  const { settings } = useApp();
  const personality = deep.personality;
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { if (!open) setConfirming(false); }, [open]);

  const sortedFunctions = personality
    ? [...personality.jung.functions].sort((a, b) => b.strength - a.strength || jungFunctionKeys.indexOf(a.code) - jungFunctionKeys.indexOf(b.code))
    : [];
  const stale = personality ? personality.deepGeneratedAt !== deep.generatedAt : false;

  return <Modal
    open={open}
    width={900}
    title="立体人格分析"
    subtitle={`${which} · 荣格八维 / 人本主义 / 心理学视角`}
    icon={<Brain size={17}/>}
    onClose={onClose}
    footer={<div className="modal-footer-actions"><button className="btn primary" onClick={onClose}>关闭</button></div>}
  >
    {!personality ? <div className="person-psy-empty">
      <div className="person-psy-empty-head">
        <div><h3>看看{which}的“模样”和真正需要什么</h3>
          <p>这不是一份“给 ta 贴标签”的结论，而是从你们这段聊天的长期详细档案出发，提出能拿去观察、核对和沟通的假设。</p></div>
        <Brain size={36}/>
      </div>
      <p className="person-deep-lead">{shortText(deep.summary, 260)}</p>
      <div className="person-psy-intro-grid">
        <article><b>荣格八维</b><p>外倾/内倾 × 思维/情感/感觉/直觉，共八项。看的是每种功能在这段聊天里的<b>显现程度</b>，不是能力高低；还会给出可能的类型线索，但只当检索用的猜测。</p></article>
        <article><b>人本主义</b><p>ta 的核心需要是什么、什么条件下觉得自己有价值、怎样被支持会感到被尊重；不会替 ta 决定，也不会替你控制 ta。</p></article>
        <article><b>心理学立体观察</b><p>情绪、压力、亲密与冲突、自我保护、做决定、自我认同六个方面，加上优势与内在拉扯，每条给出另一种解释和验证办法。</p></article>
        <article><b>可用的相处指南</b><p>可以做、尽量少做，以及 4–6 个可以拿去核对的开放问题。分析会明确写出样本和关系的边界。</p></article>
      </div>
      <p className="person-deep-note">会发送：当前这个聊天的详细详细档案摘要与要点、该成员原文节选、有依据的长期事实。不会发送其他聊天；会调用 {settings.provider === 'ollama' ? 'Ollama' : 'DeepSeek'}，可能消耗一次较长的输出额度。失败不会覆盖原有档案。</p>
      {busy && <div className="person-psy-busy"><span className="spinner"/> 正在阅读档案和原文，整理立体人格分析…</div>}
      <div className="person-psy-empty-actions">
        <button className="btn primary" disabled={busy || !settings.aiReady} onClick={onGenerate}>
          <Sparkles size={15}/>{busy ? '正在分析…' : '开始生成立体人格分析'}
        </button>
        <span>不是心理测评或临床诊断，请拿问题去核对，而不是拿它定义一个人。</span>
      </div>
    </div> : <div className="person-psy-document">
      {busy && <div className="person-psy-busy"><span className="spinner"/> 正在重新分析；旧结果暂时保留，完成后会更新。</div>}
      <p className="person-deep-lead">{personality.summary}</p>
      <div className="person-deep-meta">
        <span className={`person-psy-confidence ${confidenceClass(personality.confidence)}`}>{confidenceLabels[personality.confidence]}</span>
        <span><b>{personality.evidenceCount}</b> 条原文被引用</span>
        <span><b>{personality.model}</b> · {formatFullDateTime(personality.generatedAt)} 生成</span>
        <span>基于 {formatFullDateTime(personality.deepGeneratedAt)} 的完整详细档案</span>
      </div>
      {stale && <div className="person-deep-carry"><RefreshCw size={14}/> 详细档案后来更新过；这份人格分析基于更早一版。可以参考，但建议重新生成来反映新内容。</div>}
      <p className="person-deep-note">下面每一节都是根据文字聊天提出的可检验假设：它们描述的是 ta 在这些记录里的样子，不是全部人格；每一条都可以点原文核对，也可以在生活里验证。</p>

      <section className="person-psy-section">
        <div className="person-psy-head"><HeartHandshake size={17}/><h3>核心需求</h3><span>人本主义视角</span></div>
        <p className="person-psy-summary">{personality.humanistic.summary}</p>
        <div className="person-need-grid">
          {personality.humanistic.needs.map((need, index) => <article className="person-need-card" key={need.name + index}>
            <div className="person-need-name"><span>{String(index + 1).padStart(2, '0')}</span><h4>{need.name}</h4></div>
            <p>{need.description}</p>
            {need.when && <p className="person-psy-labeled"><b>什么时候最明显 · </b>{need.when}</p>}
            {need.support && <p className="person-psy-labeled person-psy-support"><b>相处时可以怎么做 · </b>{need.support}</p>}
            <Evidence ids={need.evidenceIds} lookup={lookup}/>
          </article>)}
        </div>
        <div className="person-psy-two-col">
          <article><h4>自我价值感</h4><p>{personality.humanistic.selfWorth}</p></article>
          <article><h4>可能的成长方向</h4><p>{personality.humanistic.growthDirection}</p></article>
        </div>
        {personality.humanistic.supportiveStance.length > 0 && <div className="person-psy-stance">
          <h4>支持原则：既不控制，也不缺席</h4>
          <ul>{personality.humanistic.supportiveStance.map((item, i) => <li key={i}>{item}</li>)}</ul>
        </div>}
      </section>

      <section className="person-psy-section">
        <div className="person-psy-head"><Brain size={17}/><h3>荣格八维</h3><span>八种认知功能</span></div>
        <p className="person-psy-summary">{personality.jung.summary}</p>
        {personality.jung.typeHints.length > 0 && <div className="person-jung-hints">
          <b>可能的类型线索 <small>只作检索线索，不是 MBTI 测评结论</small></b>
          {personality.jung.typeHints.map((hint, i) => <p key={i}><strong>{hint.label}</strong> · {hint.reason}</p>)}
        </div>}
        <p className="person-jung-note">点每一项展开。分数是“这段聊天里显现的程度”，不是 ta 的能力高低，也不是正式心理测量；没有足够证据的项目会明确标出来。</p>
        <div className="person-jung-grid">
          {sortedFunctions.map((fn, index) => <details className="person-jung-card" key={fn.code} open={index < 3}>
            <summary><span><b>{fn.code}</b> {jungFunctionDefs[fn.code].name}</span><JungStrength value={fn.strength}/></summary>
            <p>{fn.insight}</p>
            <p className="person-jung-focus">{jungFunctionDefs[fn.code].focus}</p>
            {fn.watch && <p className="person-psy-labeled"><b>怎么验证 · </b>{fn.watch}</p>}
            <Evidence ids={fn.evidenceIds} lookup={lookup}/>
          </details>)}
        </div>
        <p className="person-psy-small">{personality.jung.caveat}</p>
        <div className="person-jung-dynamics">
          <h4>荣格动力：面具、阴影与成长</h4>
          <div className="person-psy-two-col">
            {personality.jung.dynamics.map((item) => <article key={item.role} className="person-dyn-card">
              <h5>{jungDynamicDefs[item.role].title}</h5>
              <p>{item.insight}</p>
              {item.alternative && <p className="person-psy-labeled"><b>另一种解释 · </b>{item.alternative}</p>}
              <Evidence ids={item.evidenceIds} lookup={lookup}/>
            </article>)}
          </div>
        </div>
      </section>

      <section className="person-psy-section">
        <div className="person-psy-head"><ShieldCheck size={17}/><h3>心理学视角</h3><span>情绪、关系与自我</span></div>
        <p className="person-psy-summary">{personality.psychology.summary}</p>
        <div className="person-psy-grid">
          {personality.psychology.dimensions.map((dim) => <article className="person-psy-dim" key={dim.key}>
            <h4>{psychDimensionDefs[dim.key].title}</h4>
            <p>{dim.insight}</p>
            {dim.alternative && <p className="person-psy-labeled"><b>另一种解释 · </b>{dim.alternative}</p>}
            {dim.watch && <p className="person-psy-labeled"><b>怎么验证 · </b>{dim.watch}</p>}
            <Evidence ids={dim.evidenceIds} lookup={lookup}/>
          </article>)}
        </div>
        <div className="person-psy-two-col person-psy-lists">
          {personality.psychology.strengths.length > 0 && <article><h4>优势与资源</h4>
            {personality.psychology.strengths.map((item, i) => <div key={i} className="person-psy-trait">
              <b>{item.title}</b><p>{item.detail}</p><Evidence ids={item.evidenceIds} lookup={lookup}/>
            </div>)}</article>}
          {personality.psychology.tensions.length > 0 && <article><h4>内在拉扯与盲点</h4>
            {personality.psychology.tensions.map((item, i) => <div key={i} className="person-psy-trait">
              <b>{item.title}</b><p>{item.detail}</p><Evidence ids={item.evidenceIds} lookup={lookup}/>
            </div>)}</article>}
        </div>
      </section>

      <section className="person-psy-section person-psy-guide">
        <div className="person-psy-head"><Sparkles size={17}/><h3>怎么和 {which} 相处</h3><span>具体一点</span></div>
        <div className="person-psy-guide-grid">
          <article><h4>可以多做</h4><ul>{personality.guide.do.map((item, i) => <li key={i}>{item}</li>)}</ul></article>
          <article><h4>尽量少做</h4><ul>{personality.guide.avoid.map((item, i) => <li key={i}>{item}</li>)}</ul></article>
          <article><h4>可以问问 / 观察</h4><ul>{personality.guide.questions.map((item, i) => <li key={i}>{item}<ChevronRight size={12}/></li>)}</ul></article>
        </div>
        <p className="person-deep-note">问题是为了核对，不是用来审问或测试对方；如果 ta 不想回答，也尊重 ta 的边界。</p>
      </section>

      <section className="person-psy-limits">
        <h4>这份分析的边界</h4>
        <ul>{personality.limits.map((item, i) => <li key={i}>{item}</li>)}</ul>
      </section>

      <div className="person-psy-regen">
        {confirming ? <>
          <span>重新生成会再调用一次 AI，并替换当前人格分析；详细档案和原文不会变。</span>
          <button className="btn primary small" disabled={busy} onClick={() => { setConfirming(false); onGenerate(); }}>{busy ? '正在分析…' : '确认重新生成'}</button>
          <button className="btn secondary small" disabled={busy} onClick={() => setConfirming(false)}>取消</button>
        </> : <button className="btn secondary" disabled={busy} onClick={() => setConfirming(true)}><RefreshCw size={14}/>{busy ? '正在分析…' : '重新生成人格分析'}</button>}
      </div>
    </div>}
  </Modal>;
}
