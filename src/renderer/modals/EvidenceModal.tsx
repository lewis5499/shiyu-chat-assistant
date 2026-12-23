import { Check, Copy, ExternalLink, FileText, MessageCircle, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../context';
import { VoicePlayer } from '../controls';
import { Avatar, MessageTypeBadge, Modal, PlatformBadge, cx } from '../components';
import { formatFullDateTime } from '../../shared/periods';
import type { Message } from '../../shared/types';

export default function EvidenceModal({ messageId, onClose }: { messageId: string | null; onClose: () => void }) {
  const { workspace, navigate, toast } = useApp();
  const [copied, setCopied] = useState(false);
  if (!messageId) return null;
  const message = workspace.messages.find((m) => m.id === messageId);
  if (!message) return null;
  const chat = workspace.chats.find((c) => c.id === message.chatId);
  const sorted = workspace.messages.filter((m) => m.chatId === message.chatId).sort((a, b) => a.timestamp - b.timestamp);
  const index = sorted.findIndex((m) => m.id === message.id);
  const around = sorted.slice(Math.max(0, index - 2), Math.min(sorted.length, index + 3));

  async function copyId() {
    await navigator.clipboard.writeText(message!.id);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  function goToChat() {
    navigate('chats', { chatId: message!.chatId, focusMessageId: message!.id });
    onClose();
  }

  return (
    <Modal
      open={!!messageId}
      title="原始消息"
      icon={<FileText size={18} />}
      width={700}
      onClose={onClose}
      footer={
        <>
          <div className="import-footer-note"><ShieldCheck size={13} /> 来自本机的聊天记录</div>
          <div className="modal-footer-actions">
            <button className="btn secondary" onClick={onClose}>关闭</button>
            <button className="btn primary" onClick={goToChat}><MessageCircle size={14} /> 在聊天中查看 <ExternalLink size={12} /></button>
          </div>
        </>
      }
    >
      <div className="evidence-head">
        <Avatar name={chat?.name || '聊天'} chat={chat} size="lg" />
        <div className="evidence-head-main">
          <div><strong>{chat?.name || '未知聊天'}</strong>{chat && <PlatformBadge platform={chat.platform} />}</div>
          <span>{message.senderName}{message.isSelf ? '（本人）' : ''} · {formatFullDateTime(message.timestamp)}</span>
        </div>
        <MessageTypeBadge type={message.type} />
      </div>

      <div className="evidence-focus">
        <div className="evidence-focus-label">这条消息</div>
        {message.type === 'image' || message.type === 'sticker' ? (
          message.mediaRef ? (
            <img className="evidence-image" src={window.shiyu.mediaUrl(message.mediaRef)} alt={message.mediaName || '图片'} />
          ) : (
            <div className="media-missing"><span>{message.mediaName || '图片'}（没有找到文件）</span></div>
          )
        ) : message.type === 'voice' && message.mediaRef ? (
          <VoicePlayer src={window.shiyu.mediaUrl(message.mediaRef)} durationSec={message.durationSec} />
        ) : null}
        {message.text && <p className="evidence-text">{message.text}</p>}
        {message.mediaName && <small className="evidence-filename">附件：{message.mediaName}</small>}
        {message.url && <button className="link-btn" onClick={() => window.shiyu.openExternal(message.url!).catch((e) => toast((e as Error).message, 'error'))}>{message.url} <ExternalLink size={12} /></button>}
        <div className="evidence-id-row">
          <span>消息编号：{message.id}</span>
          <button className="text-btn" onClick={copyId}>{copied ? <Check size={12} /> : <Copy size={12} />} {copied ? '已复制' : '复制编号'}</button>
        </div>
      </div>

      <section className="evidence-context">
        <div className="evidence-context-head"><strong>前后文</strong></div>
        <div className="evidence-context-list">
          {around.map((m) => (
            <div className={cx('evidence-context-row', m.id === message.id && 'is-focus')} key={m.id}>
              <Avatar name={m.senderName} size="xs" color={m.isSelf ? '#3678ee' : '#8c9bb0'} />
              <div>
                <span><strong>{m.senderName}</strong><time>{formatFullDateTime(m.timestamp).slice(11)}</time>{m.id === message.id && <em>这条消息</em>}</span>
                <p>{m.type === 'text' ? m.text : `[${{ image: '图片', voice: '语音', video: '视频', file: '文件', sticker: '表情', link: '链接', location: '位置', system: '系统消息', other: '其他' }[m.type] || '附件'}] ${m.text || m.mediaName || ''}`}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </Modal>
  );
}
