import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  FileArchive,
  FileText,
  Info,
  ShieldCheck,
  Upload,
  UserRound,
} from 'lucide-react';
import { useApp } from '../context';
import { Modal, PlatformBadge, cx } from '../components';
import { SelectMenu } from '../controls';
import { formatDateTime, formatFullDateTime } from '../../shared/periods';
import type { ImportPreview, MessageType } from '../../shared/types';

const TYPE_LABEL: Record<string, string> = {
  text: '文字', image: '图片', voice: '语音', video: '视频', file: '文件', link: '链接', sticker: '表情', location: '位置', system: '系统', other: '其他',
};

export default function ImportModal({
  preview,
  onClose,
  onImported,
}: {
  preview: ImportPreview | null;
  onClose: () => void;
  onImported: (chatId: string) => void;
}) {
  const { workspace, refresh, toast } = useApp();
  const [selfId, setSelfId] = useState('');
  const [replace, setReplace] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [category, setCategory] = useState<'work' | 'personal'>('work');
  const [watchFile, setWatchFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!preview) return;
    setSelfId(preview.suggestedSelfId || (preview.isShiyuArchive ? '__none__' : ''));
    setReplace(workspace.demo && !workspace.tasks.some(t => t.origin === 'manual'));
    setCategory('work');
    setWatchFile(false);
    setConfirmReplace(false);
    setError('');
    setBusy(false);
  }, [preview?.token]);

  if (!preview) return null;
  const hasExisting = workspace.messages.length > 0 || workspace.tasks.length > 0 || workspace.reports.length > 0 || workspace.questions.length > 0;
  const needsConfirmation = hasExisting && replace && (!workspace.demo || workspace.tasks.some(t => t.origin === 'manual'));
  const names = new Map<string, number>();
  for (const s of preview.senders) names.set(s.name, (names.get(s.name) || 0) + 1);
  const senderOptions = [
    ...(preview.suggestedSelfId === '__marked__' ? [{ id: '__marked__', name: '使用文件中的本人标记', count: 0 }] : []),
    { id: '__none__', name: '本次没有我的发言', count: 0 },
    ...preview.senders,
  ];
  const self = senderOptions.find((s) => s.id === selfId);
  const counts = Object.entries(preview.typeCounts).filter(([, n]) => n > 0);

  async function close() {
    if (busy) return;
    try { await window.shiyu.cancelImport({ token: preview!.token }); } catch { /* best effort */ }
    onClose();
  }

  async function commit() {
    if (!selfId) {
      setError('请先选择哪一位是你，否则无法分清你和别人的发言。');
      return;
    }
    if (!preview || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await window.shiyu.commitImport({ token: preview.token, selfSenderId: selfId, replaceDemo: replace, confirmReplace, watchFile, category });
      await refresh();
      toast(`已导入 ${res.importedMessages} 条消息${res.skippedDuplicates > 0 ? `，跳过 ${res.skippedDuplicates} 条重复消息` : ''}。`, 'success');
      onImported(res.chatId);
      onClose();
    } catch (err) {
      const message = (err as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={!!preview}
      title="导入聊天记录"
      subtitle={`${preview.fileName} · ${preview.formatLabel}`}
      icon={<Upload size={18} />}
      width={740}
      onClose={close}
      footer={
        <>
          <div className="import-footer-note">
            <ShieldCheck size={13} /> {preview.sourceKind === 'wechat-local' ? '直接从本机微信数据库读取，不会上传' : '文件只在这台电脑上解析，不会上传'}
          </div>
          <div className="modal-footer-actions">
            <button className="btn secondary" onClick={close} disabled={busy}>取消</button>
            <button className="btn primary" onClick={commit} disabled={busy || preview.messageCount === 0 || !selfId || (needsConfirmation && !confirmReplace)}>
              {busy ? <span className="spinner" /> : <Check size={15} />}
              {busy ? '正在导入…' : !hasExisting ? '导入' : replace ? '替换并导入' : '合并导入'}
            </button>
          </div>
        </>
      }
    >
      <div className="import-summary">
        <div className="import-summary-main">
          <div className="import-chat-avatar"><FileArchive size={22} /></div>
          <div>
            <h3>{preview.chatName}</h3>
            <p>
              {(preview.chatCount || 1) > 1 ? `${preview.chatCount} 个聊天` : preview.chatKind === 'group' ? '群聊' : '私聊'} · {preview.start ? `${formatDateTime(preview.start)} 至 ${formatDateTime(preview.end)}` : '没有时间信息'}
            </p>
          </div>
        </div>
        <div className="import-summary-stats">
          <div><strong>{preview.messageCount}</strong><span>消息</span></div>
          <div><strong>{preview.senders.length}</strong><span>发送者</span></div>
          <div><strong>{preview.mediaCount}</strong><span>图片、语音等数量</span></div>
        </div>
      </div>

      <div className="import-type-row">
        {counts.map(([type, n]) => <span key={type} className="type-count-chip"><strong>{n}</strong> {TYPE_LABEL[type] || type}</span>)}
      </div>

      {preview.warnings.length > 0 && (
        <div className="inline-alert warning compact">
          <AlertTriangle size={15} />
          <div><strong>导入提示</strong>{preview.warnings.slice(0, 3).map((w, i) => <span key={i}>{w}</span>)}</div>
        </div>
      )}

      <section className="import-section">
        <div className="import-section-head">
          <div><strong><UserRound size={14} /> 哪一位是你？</strong></div>
          {preview.sourceKind === 'wechat-local' && <span className="badge-soft"><ShieldCheck size={11} /> 来自本机微信数据库</span>}
          {preview.sourceKind === 'export-files' && <span className="badge-soft"><ShieldCheck size={11} /> 批量导入</span>}
          {preview.isShiyuArchive && <span className="badge-soft"><ShieldCheck size={11} /> 文件里已经标明了你是谁</span>}
        </div>
        {preview.isShiyuArchive && self ? (
          <div className="self-selected-archive">
            <span className="self-avatar">{self.name.slice(0, 1)}</span>
            <div><strong>{self.name}</strong><span>{self.count} 条发言 · 这是文件中记录的你</span></div>
            <Check size={15} />
          </div>
        ) : (
          <div className="self-select-wrap">
            <SelectMenu
              value={selfId}
              options={senderOptions.map((s) => ({
                value: s.id,
                label: s.count > 0 ? `${s.name}（${s.count} 条）${(names.get(s.name) || 0) > 1 ? ' · ' + s.id : ''}` : s.name,
              }))}
              onChange={setSelfId}
              ariaLabel="选择本人身份"
              placeholder="请选择哪一位是你…"
            />
            {selfId && <span className="self-selected-hint">已选择：{self?.name || selfId}</span>}
          </div>
        )}
      </section>

      <section className="import-section">
        <div className="import-section-head">
          <div><strong>消息预览</strong></div>
        </div>
        <div className="import-preview-list">
          {preview.sample.map((s, i) => (
            <div className="import-preview-row" key={i}>
              <span className="import-preview-sender">{s.senderName}</span>
              <time>{formatDateTime(s.timestamp).split(' ').pop()}</time>
              <span className="import-type-pill">{TYPE_LABEL[s.type] || s.type}</span>
              <span className="import-preview-text">{s.text || '（没有文字）'}</span>
            </div>
          ))}
        </div>
      </section>

      {hasExisting && (
        <section className="import-replace-row">
          <div>
            <strong>导入方式</strong>
            <p>{replace ? `会先清空当前的 ${workspace.chats.length} 个聊天和 ${workspace.messages.length} 条消息，再导入这批记录。` : `会保留当前的 ${workspace.chats.length} 个聊天，优先按来源会话 ID 合并，缺少 ID 时按平台、类型和名称合并。如果记录里的「我」和当前不同，建议选择替换。`}</p>
          </div>
          <div className="replace-options">
            <button type="button" className={cx('replace-option', replace && 'active')} onClick={() => setReplace(true)}>
              <strong>替换当前数据</strong><span>先清空，再导入</span>
            </button>
            <button type="button" className={cx('replace-option', !replace && 'active')} onClick={() => { setReplace(false); setConfirmReplace(false); }}>
              <strong>合并到当前数据</strong><span>保留现有记录</span>
            </button>
          </div>
        </section>
      )}

      {!preview.isShiyuArchive && <div className="sy-check"><span>新会话分类</span>
        <SelectMenu ariaLabel="新会话分类" value={category} options={[{value:'work', label:'工作'}, {value:'personal', label:'私人'}]} onChange={v => setCategory(v as 'work' | 'personal')}/>
        <span>已有会话保持原分类</span></div>}
      {needsConfirmation && <label className="sy-check danger"><input type="checkbox" checked={confirmReplace} onChange={e => setConfirmReplace(e.target.checked)} />确认替换现有消息、附件、报告、问答和待办。请先备份重要数据。</label>}
      {preview.watchable && <label className="sy-check"><input type="checkbox" checked={watchFile} onChange={e => setWatchFile(e.target.checked)} />本次运行期间，每 10 秒检查所选文件，补入所选会话的新消息。退出后停止，不调用 AI。{workspace.wechatSync ? '此操作会切换跟踪来源。' : ''}</label>}
      {error && <div className="inline-alert error compact"><AlertTriangle size={15} /><div><strong>没有导入成功</strong><span>{error}</span></div></div>}
    </Modal>
  );
}
