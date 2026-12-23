import { useEffect, useState } from 'react';
import { PencilLine, Plus, Trash2 } from 'lucide-react';
import { Modal, cx } from '../components';
import type {
  ChatContext,
  ChatCorrectionNote,
  ChatCorrectionRequest,
  ChatDigest,
  MemoryFact,
  Workspace,
} from '../../shared/types';

const FACT_KINDS: { value: MemoryFact['kind']; label: string }[] = [
  { value: 'person', label: '人物' },
  { value: 'preference', label: '偏好' },
  { value: 'event', label: '事件' },
  { value: 'topic', label: '话题' },
];

type KeyPointDraft = { title: string; detail: string; isNew: boolean; evidenceIds: string[] };
type FactDraft = { id?: string; text: string; kind: MemoryFact['kind'] };

function splitTags(value: string): string[] {
  return [...new Set(value.split(/[，,、\n]+/).map((item) => item.trim()).filter(Boolean))];
}

export default function ChatCorrectionModal({
  open,
  chatId,
  context,
  digest,
  onClose,
  onSaved,
}: {
  open: boolean;
  chatId: string;
  context: ChatContext | undefined;
  digest: ChatDigest | undefined;
  onClose: () => void;
  onSaved: (workspace: Workspace) => void | Promise<void>;
}) {
  const [headline, setHeadline] = useState('');
  const [summary, setSummary] = useState('');
  const [selfSummary, setSelfSummary] = useState('');
  const [rollingSummary, setRollingSummary] = useState('');
  const [keyPoints, setKeyPoints] = useState<KeyPointDraft[]>([]);
  const [newTopics, setNewTopics] = useState('');
  const [nextFocus, setNextFocus] = useState('');
  const [facts, setFacts] = useState<FactDraft[]>([]);
  const [themes, setThemes] = useState('');
  const [notes, setNotes] = useState<ChatCorrectionNote[]>([]);
  const [removedNoteIds, setRemovedNoteIds] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setHeadline(digest?.headline || '');
    setSummary(digest?.summary || '');
    setSelfSummary(context?.selfSummary || digest?.selfSummary || '');
    setRollingSummary(context?.rollingSummary || '');
    setKeyPoints((digest?.keyPoints || []).map((point) => ({ ...point, evidenceIds: [...point.evidenceIds] })));
    setNewTopics((digest?.newTopics || []).join('、'));
    setNextFocus((digest?.nextFocus || []).join('\n'));
    setFacts((context?.facts || []).map((fact) => ({ id: fact.id, text: fact.text, kind: fact.kind })));
    setThemes((context?.themes || []).join('、'));
    setNotes([...(context?.correctionNotes || [])]);
    setRemovedNoteIds(new Set());
    setNote('');
    setError('');
    setSaving(false);
  }, [open, chatId, digest?.id]);

  if (!digest || !context) return null;

  function updatePoint(index: number, patch: Partial<KeyPointDraft>) {
    setKeyPoints((items) => items.map((item, i) => i === index ? { ...item, ...patch } : item));
  }

  function addPoint() {
    setKeyPoints((items) => [...items, { title: '', detail: '', isNew: false, evidenceIds: [] }]);
  }

  function removePoint(index: number) {
    setKeyPoints((items) => items.filter((_, i) => i !== index));
  }

  function updateFact(index: number, patch: Partial<FactDraft>) {
    setFacts((items) => items.map((item, i) => i === index ? { ...item, ...patch } : item));
  }

  function addFact() {
    setFacts((items) => [...items, { text: '', kind: 'event' }]);
  }

  function cycleFactKind(index: number) {
    setFacts((items) => items.map((item, i) => {
      if (i !== index) return item;
      const current = FACT_KINDS.findIndex((kind) => kind.value === item.kind);
      return { ...item, kind: FACT_KINDS[(current + 1) % FACT_KINDS.length].value };
    }));
  }

  function removeNote(noteId: string) {
    setNotes((items) => items.filter((item) => item.id !== noteId));
    setRemovedNoteIds((current) => new Set(current).add(noteId));
  }

  async function save() {
    if (saving) return;
    const headlineText = headline.trim();
    const summaryText = summary.trim();
    if (!headlineText || !summaryText) {
      setError('摘要标题和摘要正文不能为空。');
      return;
    }
    setSaving(true);
    setError('');
    const request: ChatCorrectionRequest = {
      chatId,
      headline: headlineText,
      summary: summaryText,
      selfSummary: selfSummary.trim(),
      rollingSummary: rollingSummary.trim(),
      keyPoints: keyPoints
        .map((point) => ({ title: point.title.trim(), detail: point.detail.trim(), isNew: point.isNew, evidenceIds: point.evidenceIds }))
        .filter((point) => point.title || point.detail),
      newTopics: splitTags(newTopics),
      nextFocus: nextFocus.split(/\n+/).map((item) => item.trim()).filter(Boolean),
      facts: facts.map((fact) => ({ ...(fact.id ? { id: fact.id } : {}), text: fact.text.trim(), kind: fact.kind })).filter((fact) => fact.text),
      themes: splitTags(themes),
      ...(note.trim() ? { note: note.trim() } : {}),
      removeNoteIds: [...removedNoteIds],
    };
    try {
      const workspace = await window.shiyu.applyChatCorrection(request);
      await onSaved(workspace);
    } catch (err) {
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="纠偏聊天总结"
      subtitle="把总结里不准确、遗漏或理解错的地方直接改掉；保存只写到本机，不会调用 AI，也不消耗 token。"
      icon={<PencilLine size={18} />}
      width={820}
      onClose={() => { if (!saving) onClose(); }}
      footer={
        <>
          <div className="import-footer-note">只改本机内容，不调用 API，不产生 token 费用</div>
          <div className="modal-footer-actions">
            <button className="btn secondary" onClick={onClose} disabled={saving}>取消</button>
            <button className="btn primary" onClick={save} disabled={saving}>
              {saving ? <span className="spinner" /> : <PencilLine size={15} />}
              {saving ? '保存中…' : '保存纠偏'}
            </button>
          </div>
        </>
      }
    >
      <div className="correction-form">
        {error && (
          <div className="inline-alert error compact">
            <PencilLine size={15} />
            <div><strong>没有保存成功</strong><span>{error}</span></div>
          </div>
        )}

        <div className="correction-grid two">
          <label className="field">
            <span>摘要标题</span>
            <input value={headline} onChange={(event) => setHeadline(event.target.value)} maxLength={80} />
          </label>
          <label className="field">
            <span>新聊到的话题（用顿号或逗号分隔）</span>
            <input value={newTopics} onChange={(event) => setNewTopics(event.target.value)} placeholder="例如：调岗、杭州见面" />
          </label>
        </div>

        <label className="field">
          <span>摘要正文（要同时写到对方和“你”）</span>
          <textarea rows={4} value={summary} onChange={(event) => setSummary(event.target.value)} />
        </label>

        <label className="field">
          <span>关于你（专门总结本人，不是对方的介绍）</span>
          <textarea
            rows={3}
            value={selfSummary}
            onChange={(event) => setSelfSummary(event.target.value)}
            placeholder="你的近况、想法、计划、偏好、情绪，以及你在这段关系或事件中的角色"
          />
        </label>

        <section className="correction-block">
          <div className="correction-block-head">
            <strong>要点</strong>
            <button type="button" className="text-btn" onClick={addPoint}><Plus size={13} /> 添加要点</button>
          </div>
          {keyPoints.length === 0 && <p className="correction-empty">还没有要点。可以添加一条，或留空。</p>}
          {keyPoints.map((point, index) => (
            <div className="correction-point" key={index}>
              <div className="correction-grid two">
                <input
                  value={point.title}
                  onChange={(event) => updatePoint(index, { title: event.target.value })}
                  placeholder="要点标题"
                  aria-label={`第 ${index + 1} 条要点标题`}
                />
                <input
                  value={point.detail}
                  onChange={(event) => updatePoint(index, { detail: event.target.value })}
                  placeholder="要点说明"
                  aria-label={`第 ${index + 1} 条要点说明`}
                />
              </div>
              <button type="button" className="icon-btn inline danger-icon" onClick={() => removePoint(index)} title="删除这条要点" aria-label={`删除第 ${index + 1} 条要点`}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </section>

        <label className="field">
          <span>下次可以接着聊（每行一条）</span>
          <textarea rows={3} value={nextFocus} onChange={(event) => setNextFocus(event.target.value)} />
        </label>

        <section className="correction-block">
          <div className="correction-block-head"><strong>聊天上下文</strong></div>
          <label className="field">
            <span>上下文摘要（右侧“聊天上下文”显示的版本）</span>
            <textarea rows={4} value={rollingSummary} onChange={(event) => setRollingSummary(event.target.value)} />
          </label>
          <div className="correction-block-head correction-facts-head">
            <span>长期记忆（点击类型标签切换人物 / 偏好 / 事件 / 话题；文字清空后保存即删除）</span>
            <button type="button" className="text-btn" onClick={addFact}><Plus size={13} /> 添加记忆</button>
          </div>
          {facts.length === 0 && <p className="correction-empty">还没有长期记忆。</p>}
          {facts.map((fact, index) => (
            <div className="correction-fact" key={fact.id || `new-${index}`}>
              <button
                type="button"
                className={cx('fact-kind', `fact-${fact.kind}`)}
                onClick={() => cycleFactKind(index)}
                title="点击切换类型"
              >
                {FACT_KINDS.find((kind) => kind.value === fact.kind)?.label || '话题'}
              </button>
              <input
                value={fact.text}
                onChange={(event) => updateFact(index, { text: event.target.value })}
                placeholder="值得长期记住的事实、偏好、关系或约定"
                aria-label={`第 ${index + 1} 条长期记忆`}
              />
              <button type="button" className="icon-btn inline danger-icon" onClick={() => setFacts((items) => items.filter((_, i) => i !== index))} title="删除这条记忆" aria-label={`删除第 ${index + 1} 条长期记忆`}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <label className="field correction-theme-field">
            <span>常聊的话题（用顿号或逗号分隔）</span>
            <input value={themes} onChange={(event) => setThemes(event.target.value)} />
          </label>
        </section>

        <section className="correction-block correction-notes-block">
          <div className="correction-block-head"><strong>纠偏备注（以后手动让 AI 总结时会参考）</strong></div>
          {notes.length > 0 && (
            <ul className="correction-note-list">
              {notes.map((item) => (
                <li key={item.id}>
                  <span>{item.text}</span>
                  <button type="button" className="icon-btn inline danger-icon" onClick={() => removeNote(item.id)} title="删除这条纠偏备注" aria-label="删除这条纠偏备注">
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <textarea
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="例如：上面第 2 条不是风险，只是玩笑；或者：我并没有决定去杭州，只是在考虑。"
          />
          <small className="field-help">这些备注会以“用户人工纠偏”的身份进入以后手动总结的 prompt，优先级高于聊天原文。保存时不会调用 AI；只有你下次点击总结按钮才会消耗 token。</small>
        </section>
      </div>
    </Modal>
  );
}
