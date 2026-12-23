import { useEffect, useRef, useState } from 'react';
import { MessageSquareText, PencilLine, Send, Sparkles } from 'lucide-react';
import { Modal, cx } from '../components';
import type {
  ChatContext,
  ChatCorrectionTurn,
  ChatDigest,
  Workspace,
} from '../../shared/types';

export default function ChatCorrectionModal({
  open,
  chatId,
  chatName,
  context,
  digest,
  onClose,
  onUpdated,
}: {
  open: boolean;
  chatId: string;
  chatName: string;
  context: ChatContext | undefined;
  digest: ChatDigest | undefined;
  onClose: () => void;
  onUpdated: (workspace: Workspace) => void | Promise<void>;
}) {
  const [currentDigest, setCurrentDigest] = useState<ChatDigest | undefined>(digest);
  const [currentContext, setCurrentContext] = useState<ChatContext | undefined>(context);
  const [turns, setTurns] = useState<ChatCorrectionTurn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setCurrentDigest(digest);
    setCurrentContext(context);
    setTurns(context?.correctionTurns || []);
    setInput('');
    setError('');
    setSending(false);
  }, [open, chatId, digest?.id]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, sending, open]);

  if (!digest || !context) return null;
  const shown = currentDigest || digest;
  const shownContext = currentContext || context;

  async function send() {
    const message = input.trim();
    if (!message || sending) return;
    const optimistic: ChatCorrectionTurn = {
      id: `local_${Date.now()}`,
      role: 'user',
      text: message,
      createdAt: Date.now(),
    };
    setInput('');
    setError('');
    setSending(true);
    setTurns((items) => [...items, optimistic]);
    try {
      const result = await window.shiyu.correctChatSummary({ chatId, message });
      setCurrentDigest(result.digest);
      setCurrentContext(result.context);
      setTurns(result.context.correctionTurns || []);
      await onUpdated(result.workspace);
    } catch (err) {
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
      setInput(message);
      setTurns((items) => items.filter((item) => item.id !== optimistic.id));
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open={open}
      title="和 AI 对话纠偏"
      subtitle="像聊天一样告诉 AI 哪里不对、哪里漏了；它会按你的反馈把摘要、关于你、要点和长期记忆一起重写。"
      icon={<PencilLine size={18} />}
      width={800}
      onClose={() => { if (!sending) onClose(); }}
      footer={
        <>
          <div className="import-footer-note">只有点「发送反馈」才会调用 AI 重写并保存；不发送不消耗 token</div>
          <div className="modal-footer-actions">
            <button className="btn secondary" onClick={onClose} disabled={sending}>关闭</button>
          </div>
        </>
      }
    >
      <div className="correction-dialog">
        <div className="correction-current">
          <div className="correction-current-head">
            <span className="mini-caption">当前总结 · {chatName}</span>
            {shown.editedAt && <span className="digest-edited"><PencilLine size={11} /> 已人工纠偏</span>}
          </div>
          <strong>{shown.headline}</strong>
          <p>{shown.summary}</p>
          {shown.selfSummary && (
            <div className="digest-self">
              <span className="mini-caption">关于你</span>
              <p>{shown.selfSummary}</p>
            </div>
          )}
        </div>

        <div className="correction-chat" ref={listRef} aria-live="polite">
          {turns.length === 0 && (
            <div className="correction-msg assistant">
              <span className="correction-msg-role"><Sparkles size={12} /> AI</span>
              <p>这是当前的总结。你可以直接告诉我哪里不准确、哪里漏了，或者希望我多写一点关于你自己的什么。比如：“这些不是风险，只是开玩笑”“我还没有决定去杭州，只是在考虑”“摘要里也要多总结我自己的状态”。我会据此重写整份总结；只有你点「发送反馈」时才会调用 AI。</p>
            </div>
          )}
          {turns.map((turn) => (
            <div className={cx('correction-msg', turn.role)} key={turn.id}>
              <span className="correction-msg-role">{turn.role === 'user' ? '你' : <><Sparkles size={12} /> AI</>}</span>
              <p>{turn.text}</p>
            </div>
          ))}
          {sending && (
            <div className="correction-msg assistant pending">
              <span className="correction-msg-role"><Sparkles size={12} /> AI</span>
              <p><span className="spinner inline-spinner" /> 正在根据你的反馈重写标题、摘要、关于你、要点、长期记忆和上下文…</p>
            </div>
          )}
        </div>

        {error && (
          <div className="inline-alert error compact">
            <PencilLine size={15} />
            <div><strong>这次反馈没有保存成功</strong><span>{error}</span></div>
          </div>
        )}

        <div className="correction-composer">
          <textarea
            rows={3}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="输入你的想法或纠偏… 例如：这几条不是风险，只是玩笑；我目前没有决定去杭州，只是在考虑；也请多总结我自己的状态。"
            aria-label="纠偏反馈"
            disabled={sending}
          />
          <button className="btn primary" onClick={send} disabled={sending || !input.trim()} title="发送后会调用 AI（DeepSeek 或本机 Ollama）重写这份总结并消耗 token">
            {sending ? <span className="spinner" /> : <Send size={15} />}
            {sending ? '正在重写…' : '发送反馈'}
          </button>
        </div>
        <div className="correction-composer-hint">
          <MessageSquareText size={12} />
          Enter 发送，Shift+Enter 换行。发送反馈会调用 AI 重写并保存整份总结（消耗 token）；关闭、浏览或只输入文字不会调用 AI。
          {shownContext.correctionNotes?.length ? ` 已记录 ${shownContext.correctionNotes.length} 条反馈，后续手动总结也会参考。` : ''}
        </div>
      </div>
    </Modal>
  );
}
