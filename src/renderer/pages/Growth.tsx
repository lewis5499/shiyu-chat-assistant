import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BrainCircuit,
  CheckCircle2,
  Compass,
  HeartHandshake,
  Lightbulb,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sprout,
  Target,
  TrendingUp,
  UserRound,
  ChevronRight,
  ScanSearch,
} from 'lucide-react';
import { useApp } from '../context';
import { EmptyState, Modal, cx } from '../components';
import type { SelfPortraitDeepDive } from '../../shared/types';

const PAUSE_STEPS = [
  '先分清：对方说的是事实、感受、请求，还是评价？我是在回应这句话，还是我脑补的故事？',
  '先确认：我真的理解对方了吗？要不要先复述一句、问一个具体问题，再表达自己？',
  '再看自己：我现在是什么感受和需要？这次对话里，我的目标、边界和底线是什么？',
  '再选说法：先回应感受或确认事实，再表达自己；给选择，不替对方决定；不确定就说不确定。',
  '留一点时间：情绪最满时先不承诺；重要的话可以缓一缓，等半小时再回。',
];

const ANGLES = [
  { name: '先共情', hint: '对方在情绪里时，先说“听起来确实挺难受的”，别急着讲道理。' },
  { name: '先确认事实', hint: '信息不完整时先问：“我理解是……对吗？”再回应。' },
  { name: '表达感受与需要', hint: '用“我有点担心……我希望……”而不是“你总是……”。' },
  { name: '给选择', hint: '给两个可行方案或时间点，让对方参与决定，不替对方做主。' },
  { name: '明确边界', hint: '说清我能做到什么、什么时候、做不到什么；温和而具体。' },
  { name: '推迟决定', hint: '没想好时诚实说“我需要想一下，今晚给你答复”，比硬答应更负责。' },
  { name: '轻松化解', hint: '关系近、对方在开玩笑时，先接住情绪或自嘲一句，再转回正题。' },
  { name: '直接请求', hint: '别让对方猜：把需要说成一个具体、可执行的小请求。' },
];

const TECHNIQUES = [
  { name: '事实—感受—需要—请求', how: '把“你总是不回我”换成“这周有两次消息隔了很久（事实）；我有点不安（感受）；我希望知道你怎么想（需要）；能不能忙时发个表情？(请求)”' },
  { name: '复述确认', how: '先用自己的话复述对方：“你的意思是……我有没有理解偏？”确认后再给观点。' },
  { name: '先问再答', how: '先问“你现在想听建议，还是只想吐槽一下？”避免给错回应。' },
  { name: '我句式', how: '少用“你让我……”，多说“当……时，我感到……，因为我看重……”。' },
  { name: '给选项而不是替对方决定', how: '“周末我可以在周六下午或周日上午，你更想哪一个？”既表达意愿又保留空间。' },
  { name: '把问题拆成下一步', how: '把“怎么办”拆成：已知事实 → 还缺什么 → 谁来做 → 什么时候确认。' },
  { name: '情绪与事实分栏', how: '先写下事实（他/她说了什么），再写自己的解释和情绪；往往能看见脑补的部分。' },
  { name: '暂停与修复', how: '吵起来时先停十分钟；回来时先说“我刚才声音大了，不是想否定你”，再谈问题。' },
];

function timeLabel(ts: number): string {
  const date = new Date(ts);
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export default function Growth() {
  const { workspace, settings, refresh, toast, navigate } = useApp();
  const [busy, setBusy] = useState(false);
  const [deepDetail, setDeepDetail] = useState<SelfPortraitDeepDive | null>(null);
  const portrait = workspace.selfPortrait;

  const local = useMemo(() => {
    const countByChat = new Map<string, number>();
    for (const message of workspace.messages) countByChat.set(message.chatId, (countByChat.get(message.chatId) || 0) + 1);
    const cards = workspace.chats
      .map((chat) => {
        const context = workspace.contexts[chat.id];
        const digests = workspace.digests.filter((digest) => digest.chatId === chat.id).sort((a, b) => b.createdAt - a.createdAt);
        const selfSummary = context?.selfSummary || digests[0]?.selfSummary || '';
        return { chat, context, digests, selfSummary, count: countByChat.get(chat.id) || 0 };
      })
      .filter((item) => item.selfSummary || item.digests.length > 0 || item.context?.facts.length)
      .sort((a, b) => b.count - a.count);
    const themeCounts = new Map<string, number>();
    for (const item of cards) {
      for (const theme of item.context?.themes || []) themeCounts.set(theme, (themeCounts.get(theme) || 0) + 1);
    }
    const themes = [...themeCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const summaryCount = workspace.digests.length;
    const selectedSummaryCount = cards.slice(0, 10).reduce((sum, item) => sum + item.digests.length, 0);
    // Only new summaries or user corrections make a portrait stale. Viewing or
    // generating a memory map updates context.updatedAt but does not change the
    // underlying self-summary, so it must not reset the "stale" flag.
    const memoryUpdatedAt = Math.max(
      0,
      ...workspace.digests.map((digest) => digest.createdAt),
      ...Object.values(workspace.contexts).flatMap((context) => [
        ...(context.correctionNotes || []).map((note) => note.createdAt),
        ...(context.correctionTurns || []).map((turn) => turn.createdAt),
      ]),
    );
    return { cards, themes, summaryCount, selectedSummaryCount, memoryUpdatedAt };
  }, [workspace]);

  const stale = !!portrait && (
    portrait.sourceChatCount !== Math.min(local.cards.length, 10)
    || portrait.sourceSummaryCount !== local.selectedSummaryCount
    || portrait.generatedAt < local.memoryUpdatedAt - 1000
  );

  async function generate() {
    if (busy) return;
    if (local.cards.length === 0) {
      toast('还没有聊天总结；先到聊天页手动总结至少一个聊天，再来生成自我画像。', 'info');
      return;
    }
    setBusy(true);
    try {
      await window.shiyu.generateSelfPortrait();
      await refresh();
      toast('自我画像已生成（这次由你手动触发 AI）。', 'success');
    } catch (err) {
      toast(`没有生成自我画像：${(err as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  const play = portrait?.replyPlaybook;
  const pauseSteps = play?.pauseSteps?.length ? play.pauseSteps : PAUSE_STEPS;
  const angles = play?.angles?.length ? play.angles : ANGLES;
  const techniques = play?.techniques?.length ? play.techniques : TECHNIQUES;

  if (local.cards.length === 0) {
    return (
      <>
        <div className="page-head"><div><h1>自我画像</h1><p className="page-sub">从多个聊天里看见自己：优势、盲点、关系模式，以及下一句可以怎么说。</p></div></div>
        <div className="page-body">
          <div className="card">
            <EmptyState
              icon={<Sprout size={24} />}
              title="先积累一点关于你的总结"
              description="去「聊天」里手动总结 1–2 个重要聊天。总结会生成「关于你」的段落和长期记忆；之后这里会把它们汇成一份跨聊天的自我画像，并给出回复角度、下一句怎么说和这周可以做的练习。AI 只在你点击生成时调用。"
              action={<button className="btn primary" onClick={() => navigate('chats')}><MessageCircle size={15} /> 去聊天页</button>}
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
          <h1>自我画像</h1>
          <p className="page-sub">从多个聊天里看见自己：我在不同关系里是谁、做得好的地方、可以练习的地方，以及下一句可以怎么说。</p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className={cx('btn', portrait ? 'secondary' : 'primary')}
            onClick={generate}
            disabled={busy}
            title="手动触发：调用 AI 读取已有总结和长期记忆，生成跨聊天的自我画像；会消耗 token，不会自动调用"
          >
            {busy ? <span className="spinner" /> : portrait ? <RefreshCw size={14} /> : <Sparkles size={15} />}
            {busy ? 'AI 正在整理你的画像…' : portrait ? 'AI 重新生成画像' : 'AI 生成自我画像'}
          </button>
        </div>
      </div>

      <div className="page-body growth-page">
        <section className="card growth-hero">
          <div className="growth-hero-icon"><Sprout size={26} /></div>
          <div className="growth-hero-main">
            <div className="growth-hero-kicker">
              <span className="mini-caption">跨聊天 · 自我成长</span>
              {portrait ? <span className="growth-badge ai">AI 生成</span> : <span className="growth-badge local">本地基线</span>}
            </div>
            <h2>{portrait?.headline || '从聊天里，先看见现在的你'}</h2>
            <p className="growth-overview">
              {portrait?.overview || `已有 ${local.cards.length} 个聊天留下了总结或长期记忆，共 ${local.summaryCount} 版。下面是本地整理的“不同关系里的你”和通用思考框架；点右上角「AI 生成自我画像」，会把这些总结和「关于你」的段落汇成一份完整的优势、盲点、关系模式与回复建议。`}
            </p>
            <div className="growth-meta-row">
              <span><MessageCircle size={12} /> {local.cards.length} 个聊天有记忆</span>
              <span><BrainCircuit size={12} /> {local.summaryCount} 版总结</span>
              {portrait && <span><Sparkles size={12} /> {timeLabel(portrait.generatedAt)} 生成 · {portrait.model || 'AI'}</span>}
              {portrait && <span><UserRound size={12} /> 基于 {portrait.sourceChatCount} 个聊天</span>}
            </div>
          </div>
          <div className="growth-hero-side">
            <div className="growth-local-stat"><strong>{local.cards.length}</strong><span>个聊天</span></div>
            <div className="growth-local-stat"><strong>{local.summaryCount}</strong><span>版总结</span></div>
            <div className="growth-local-stat"><strong>{local.themes.length}</strong><span>个共同话题</span></div>
          </div>
        </section>

        {stale && (
          <div className="inline-alert compact growth-stale">
            <RefreshCw size={14} />
            <div><strong>有新总结或纠偏了</strong><span>这份画像是之前生成的；点右上角「AI 重新生成画像」可纳入最新内容（手动触发，消耗 token）。</span></div>
          </div>
        )}
        {!portrait && (
          <div className="growth-local-note">
            <ShieldCheck size={13} />
            <span>下面先展示本地能从已有总结里直接整理出的内容，以及通用的沟通思考框架，不调用 AI。AI 生成只会读取已有总结、关于你和长期记忆（不会重新读取全部原始聊天）；只在你手动点击时调用。</span>
          </div>
        )}

        <section className="card growth-card growth-deep-section">
          <div className="growth-card-head">
            <span className="growth-card-icon purple"><ScanSearch size={16} /></span>
            <div><h3>深层自画像 · 从事实到机制</h3><p>不是只列标签：每张卡片都写清判断、证据来源、为什么会这样、反例和边界、代价与可试行动。点卡片查看完整分析。</p></div>
            {portrait?.deepDives?.length ? <span className="growth-deep-count">{portrait.deepDives.length} 个深层主题</span> : null}
          </div>
          {portrait?.deepDives?.length ? (
            <div className="growth-deep-grid">
              {portrait.deepDives.map((item, index) => (
                <button type="button" className="growth-deep-card" key={item.dimension + index} onClick={() => setDeepDetail(item)}>
                  <span className="growth-deep-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="growth-deep-copy">
                    <em>{item.lens ? item.lens + ' · ' : ''}{item.dimension}</em>
                    <strong>{item.insight}</strong>
                    <p>{item.evidence}</p>
                  </span>
                  <span className="growth-deep-more">证据 · 机制 · 行动 <ChevronRight size={13} /></span>
                </button>
              ))}
            </div>
          ) : portrait ? (
            <div className="growth-deep-empty">
              <p>这一版画像生成于旧版本，还没有深层自画像卡片。重新生成一次后，会加入“核心需要、情绪触发、防御方式、关系循环、决策执行、优势代价与变化轨迹”等深层分析。</p>
              <button type="button" className="btn secondary small" onClick={generate} disabled={busy}><Sparkles size={13} /> AI 重新生成深层画像</button>
            </div>
          ) : (
            <div className="growth-deep-empty"><p>生成 AI 自我画像后，这里会出现可点开的深层分析卡片；它会解释跨聊天的模式与依据，而不只是给出形容词。</p></div>
          )}
        </section>

        <section className="card growth-card growth-future-section">
          <div className="growth-card-head">
            <span className="growth-card-icon teal"><Compass size={16} /></span>
            <div><h3>上帝视角 · 人生发展与未来规划</h3><p>把多个聊天里的时间线拉到更远处：现在处在哪个章节、哪些模式在重复、未来可能走向哪里，以及接下来可以怎么选。</p></div>
            {portrait?.futureOutlook ? <span className="growth-deep-count">发展推演 · 非预言</span> : null}
          </div>
          {portrait?.futureOutlook ? (
            <div className="growth-future-body">
              <p className="growth-future-trajectory">{portrait.futureOutlook.trajectory}</p>
              <div className="growth-future-grid">
                <section className="growth-future-block">
                  <h4>重要转折</h4>
                  {portrait.futureOutlook.turningPoints.length ? (
                    <ul className="growth-future-list">
                      {portrait.futureOutlook.turningPoints.map((item, index) => <li key={index}>{item}</li>)}
                    </ul>
                  ) : <p>现有总结还不足以判断。</p>}
                </section>
                <section className="growth-future-block growth-future-compass">
                  <h4>未来 3–6 个月的指南针</h4>
                  {portrait.futureOutlook.compass.length ? (
                    <ul className="growth-future-list">
                      {portrait.futureOutlook.compass.map((item, index) => <li key={index}>{item}</li>)}
                    </ul>
                  ) : <p>现有总结还不足以判断。</p>}
                </section>
              </div>
              <div className="growth-future-scenarios">
                {portrait.futureOutlook.scenarios.map((scenario, index) => (
                  <article className="growth-future-scenario" key={scenario.horizon + index}>
                    <div className="growth-future-scenario-top"><span>{String(index + 1).padStart(2, '0')}</span><em>{scenario.horizon}</em></div>
                    <strong>{scenario.title}</strong>
                    <p>{scenario.ifThen}</p>
                    <small><b>早期信号</b>{scenario.signals}</small>
                  </article>
                ))}
              </div>
              <p className="growth-future-note">这些情境是从已有总结和模式推演出的可能性，不是命运或预测。你可以把“早期信号”当作观察自己的线索，在现实里调整下一步。</p>
            </div>
          ) : portrait ? (
            <div className="growth-deep-empty"><p>这版画像生成于较早版本，还没有“上帝视角”发展推演。重新生成一次后，会加入发展主线、重要转折、2–3 个未来情境和未来 3–6 个月的行动指南。</p></div>
          ) : (
            <div className="growth-deep-empty"><p>生成 AI 自我画像后，这里会跨聊天、跨时间地回看你的发展阶段，并给出条件性的未来情境与选择方向。</p></div>
          )}
        </section>

        <div className="growth-grid two">
          <section className="card growth-card">
            <div className="growth-card-head"><span className="growth-card-icon blue"><UserRound size={16} /></span><div><h3>我在不同关系里的样子</h3><p>对方是谁，你又是谁；既看自己，也看关系里的另一个人。</p></div></div>
            {portrait?.relationships?.length ? (
              <div className="growth-relationships">
                {portrait.relationships.map((rel, index) => {
                  const target = workspace.chats.find((chat) => chat.name === rel.chat);
                  return (
                    <article className="growth-rel-card" key={index}>
                      <div className="growth-rel-head">
                        <strong>{rel.chat}</strong>
                        {target && <button className="text-btn" onClick={() => navigate('chats', { chatId: target.id })}>打开聊天 <ArrowRight size={11} /></button>}
                      </div>
                      <div className="growth-rel-row"><span>对方在你眼里</span><p>{rel.otherIdentity}</p></div>
                      <div className="growth-rel-row you"><span>在这段关系里的你</span><p>{rel.yourIdentity}</p></div>
                      <div className="growth-rel-row dynamic"><span>你们的互动模式</span><p>{rel.dynamic}</p></div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="growth-local-cards">
                {local.cards.slice(0, 8).map((item) => (
                  <article className="growth-self-card" key={item.chat.id}>
                    <div className="growth-rel-head">
                      <strong>{item.chat.name}</strong>
                      <button className="text-btn" onClick={() => navigate('chats', { chatId: item.chat.id })}>打开聊天 <ArrowRight size={11} /></button>
                    </div>
                    <p>{item.selfSummary || '这个聊天的总结里还没有单独写“关于你”；可以在聊天里用「纠偏」对话补上，或重新手动总结。'}</p>
                    <div className="growth-self-meta">{item.count} 条消息 · {item.digests.length} 版总结{item.context?.themes?.length ? ` · ${item.context.themes.slice(0, 3).join(' / ')}` : ''}</div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="card growth-card">
            <div className="growth-card-head"><span className="growth-card-icon green"><TrendingUp size={16} /></span><div><h3>做得好的地方</h3><p>从聊天里能看见的优势与资源，不是空泛的夸奖。</p></div></div>
            {portrait?.strengths?.length ? (
              <div className="growth-item-list">
                {portrait.strengths.map((item, index) => (
                  <article className="growth-item" key={index}>
                    <div className="growth-item-title"><CheckCircle2 size={14} /> <strong>{item.title}</strong></div>
                    <p>{item.summary}</p>
                    {item.example && <small>例：{item.example}</small>}
                  </article>
                ))}
              </div>
            ) : (
              <div className="growth-placeholder">
                <p>AI 生成后，会从你多个聊天里的表现归纳做得好的地方——比如如何接住情绪、如何推进事情、哪些时刻你其实很可靠。</p>
                <button className="btn secondary small" onClick={generate} disabled={busy}><Sparkles size={13} /> AI 生成后查看</button>
              </div>
            )}
          </section>
        </div>

        <div className="growth-grid two">
          <section className="card growth-card">
            <div className="growth-card-head"><span className="growth-card-icon amber"><Lightbulb size={16} /></span><div><h3>可以练习的地方</h3><p>社交里的不足与盲点：描述行为与影响，不贴标签。</p></div></div>
            {portrait?.growthAreas?.length ? (
              <div className="growth-item-list">
                {portrait.growthAreas.map((item, index) => (
                  <article className="growth-item practice" key={index}>
                    <div className="growth-item-title"><Target size={14} /> <strong>{item.title}</strong></div>
                    <p>{item.summary}</p>
                    {item.example && <small>可以试试：{item.example}</small>}
                  </article>
                ))}
              </div>
            ) : (
              <div className="growth-placeholder">
                <p>生成后会温和地指出可能的盲点（比如急着给建议、不好意思拒绝、过度自嘲），并给出可以替换的具体做法。</p>
                <button className="btn secondary small" onClick={generate} disabled={busy}><Sparkles size={13} /> AI 生成后查看</button>
              </div>
            )}
          </section>

          <section className="card growth-card">
            <div className="growth-card-head"><span className="growth-card-icon purple"><Compass size={16} /></span><div><h3>沟通与关系模式</h3><p>你在关系里的习惯、角色和反复出现的模式。</p></div></div>
            {portrait ? (
              <>
                {portrait.traits.length > 0 && (
                  <div className="growth-trait-chips">
                    {portrait.traits.map((trait, index) => (
                      <div className="growth-trait" key={index}><strong>{trait.title}</strong><span>{trait.summary}</span></div>
                    ))}
                  </div>
                )}
                {portrait.communicationPatterns.length > 0 && (
                  <ul className="growth-dot-list">
                    {portrait.communicationPatterns.map((pattern, index) => <li key={index}>{pattern}</li>)}
                  </ul>
                )}
              </>
            ) : (
              <div className="growth-placeholder"><p>生成后会归纳你的沟通习惯、关系角色和反复出现的模式；也会写出你在不同关系里呈现的不同侧面。</p></div>
            )}
          </section>
        </div>

        <section className="card growth-card growth-playbook">
          <div className="growth-card-head"><span className="growth-card-icon blue"><BrainCircuit size={16} /></span><div><h3>{portrait ? '回复前先想 · 思考技术' : '回复前先想 · 通用思考框架'}</h3><p>{portrait ? '结合你的模式给出的思考角度；每次回消息前可以用它们过一遍。' : '在拿到 AI 画像之前，这套通用清单也可以直接帮你想清楚怎么回。'}</p></div></div>
          <div className="growth-playbook-grid">
            <div className="growth-playbook-block">
              <h4><span>1</span> 回复前，先停一下</h4>
              <ol className="growth-steps">
                {pauseSteps.map((step, index) => <li key={index}>{step}</li>)}
              </ol>
            </div>
            <div className="growth-playbook-block">
              <h4><span>2</span> 可以从哪些角度想</h4>
              <div className="growth-angle-grid">
                {angles.map((angle, index) => (
                  <div className="growth-angle" key={index}><strong>{angle.name}</strong><span>{angle.hint}</span></div>
                ))}
              </div>
            </div>
            <div className="growth-playbook-block">
              <h4><span>3</span> 思考技术 & 解决问题</h4>
              <div className="growth-tech-list">
                {techniques.map((tech, index) => (
                  <div className="growth-tech" key={index}><strong>{tech.name}</strong><span>{tech.how}</span></div>
                ))}
              </div>
            </div>
            {!!play?.avoid?.length && (
              <div className="growth-playbook-block">
                <h4><span>4</span> 容易让关系变差的做法</h4>
                <ul className="growth-avoid-list">
                  {play.avoid.map((item, index) => <li key={index}>{item}</li>)}
                </ul>
              </div>
            )}
          </div>
        </section>

        <section className="card growth-card growth-next-lines">
          <div className="growth-card-head"><span className="growth-card-icon rose"><MessageCircle size={16} /></span><div><h3>下一句，可以怎么说</h3><p>{portrait ? '按常见场景给出的自然口语示例；先看是否贴你们的真实关系，再改成自己的话。' : '生成画像后，会按你们的聊天场景给出下一句可以直接说的话，以及为什么这样说。'}</p></div></div>
          {portrait?.replyPlaybook?.nextLines?.length ? (
            <div className="growth-next-grid">
              {portrait.replyPlaybook.nextLines.map((line, index) => (
                <article className="growth-next-card" key={index}>
                  <span className="growth-next-when">{line.when}</span>
                  <p>“{line.say}”</p>
                  {line.why && <small>{line.why}</small>}
                </article>
              ))}
            </div>
          ) : (
            <div className="growth-placeholder">
              <p>这里会给出具体场景下的“下一句怎么说”，例如对方迟迟没回、对方在情绪里、你想拒绝又不想伤人、需要确认一件事时。</p>
              <button className="btn secondary small" onClick={generate} disabled={busy}><Sparkles size={13} /> AI 生成后查看</button>
            </div>
          )}
        </section>

        {!!portrait?.practices?.length && (
          <section className="card growth-card growth-practices">
            <div className="growth-card-head"><span className="growth-card-icon green"><HeartHandshake size={16} /></span><div><h3>这周可以做的小练习</h3><p>把“知道”变成“做到”：一次只练一个小动作。</p></div></div>
            <div className="growth-practice-grid">
              {portrait.practices.map((item, index) => (
                <article className="growth-practice" key={index}>
                  <span className="growth-practice-num">{index + 1}</span>
                  <div><strong>{item.title}</strong><p>{item.summary}</p>{item.example && <small>{item.example}</small>}</div>
                </article>
              ))}
            </div>
          </section>
        )}

        {!!local.themes.length && (
          <section className="card growth-card growth-themes">
            <div className="growth-card-head"><span className="growth-card-icon teal"><TrendingUp size={16} /></span><div><h3>反复出现的话题</h3><p>来自各聊天长期主题的本地汇总；点进去看对应的聊天。</p></div></div>
            <div className="growth-theme-cloud">
              {local.themes.map(([theme, count]) => (
                <span className="growth-theme-tag" key={theme}>{theme}<i>{count}</i></span>
              ))}
            </div>
          </section>
        )}

        <div className="growth-disclaimer">
          <ShieldCheck size={13} />
          <span>AI 的观察只基于已有总结和长期记忆，可能有偏差，不是心理诊断，也不替你或别人下结论；你比任何画像都更了解自己。涉及重要决定时，请以你的真实感受、边界和可信赖的人的意见为准。{!settings.aiReady ? ' 当前未配置可用的 AI（DeepSeek API Key 或本机 Ollama），可以先看本地基线；配置后再用 AI 生成画像。' : ''}</span>
        </div>
      </div>

      <Modal
        open={!!deepDetail}
        width={760}
        title={deepDetail?.dimension || '深层自画像'}
        subtitle={(deepDetail?.lens ? deepDetail.lens + ' · ' : '') + '判断、证据、机制、边界与行动'}
        icon={<ScanSearch size={17} />}
        onClose={() => setDeepDetail(null)}
      >
        {deepDetail && (
          <div className="growth-deep-detail">
            <section className="growth-deep-lead"><span>核心判断</span><p>{deepDetail.insight}</p></section>
            <div className="growth-deep-detail-grid">
              <section><h4>证据与来源</h4><p>{deepDetail.evidence}</p></section>
              <section><h4>为什么会这样</h4><p>{deepDetail.mechanism}</p></section>
              <section><h4>反例、例外与边界</h4><p>{deepDetail.nuance || '现有资料不足以判断，需要更多记录再验证。'}</p></section>
              <section><h4>好处与代价</h4><p>{deepDetail.impact}</p></section>
            </div>
            <section className="growth-deep-action"><h4>可以试的小行动</h4><p>{deepDetail.action}</p></section>
            <p className="growth-deep-footnote">这份分析只依据已有聊天总结与长期记忆，不是心理诊断；你可以把“不确定/可能”的内容当作假设，用实际经历检验。</p>
          </div>
        )}
      </Modal>
    </>
  );
}
