import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  MessageSquareText,
  Search,
  UsersRound,
} from 'lucide-react';
import { Modal, cx } from '../components';
import { DateField } from '../controls';
import {
  addDaysKey,
  endOfDay,
  formatDateTime,
  fromDateKey,
  startOfDay,
  toDateKey,
} from '../../shared/periods';
import type { ImportPreview, WechatChatList } from '../../shared/types';

type RangeMode = '30' | '90' | '365' | 'all' | 'custom';

const RANGES: { value: RangeMode; label: string }[] = [
  { value: '30', label: '最近 30 天' },
  { value: '90', label: '最近 90 天' },
  { value: '365', label: '最近一年' },
  { value: 'all', label: '全部历史' },
  { value: 'custom', label: '自定义' },
];

function rangeFromMode(mode: RangeMode, startKey: string, endKey: string): { startMs: number; endMs: number } {
  const today = new Date();
  if (mode === 'all') return { startMs: 0, endMs: endOfDay(today.getTime()) };
  if (mode === 'custom') {
    return {
      startMs: startOfDay(fromDateKey(startKey).getTime()),
      endMs: endOfDay(fromDateKey(endKey).getTime()),
    };
  }
  const days = Number(mode);
  const startDate = addDaysKey(toDateKey(today), -(days - 1));
  return {
    startMs: startOfDay(fromDateKey(startDate).getTime()),
    endMs: endOfDay(today.getTime()),
  };
}

export default function WechatImportModal({
  open,
  onClose,
  onPreview,
}: {
  open: boolean;
  onClose: () => void;
  onPreview: (preview: ImportPreview) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [list, setList] = useState<WechatChatList | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rangeMode, setRangeMode] = useState<RangeMode>('30');
  const [startKey, setStartKey] = useState(toDateKey(Date.now() - 29 * 86_400_000));
  const [endKey, setEndKey] = useState(toDateKey(Date.now()));
  const [scanNonce, setScanNonce] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    requestSeq.current += 1;
    setLoading(true);
    setBusy(false);
    setError('');
    setList(null);
    setQuery('');
    setRangeMode('30');
    setStartKey(toDateKey(Date.now() - 29 * 86_400_000));
    setEndKey(toDateKey(Date.now()));
    window.shiyu.listWechatChats().then((result) => {
      if (cancelled) return;
      if (!result) {
        setError('没有找到可读取的本机微信账号。');
        return;
      }
      setList(result);
      setSelected(new Set(result.chats.map((chat) => chat.username)));
    }).catch((err) => {
      if (cancelled) return;
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, scanNonce]);

  const filtered = useMemo(() => {
    if (!list) return [];
    const needle = query.trim().toLowerCase();
    if (!needle) return list.chats;
    return list.chats.filter((chat) => chat.name.toLowerCase().includes(needle) || chat.username.toLowerCase().includes(needle));
  }, [list, query]);

  function toggle(username: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(username)) next.delete(username);
      else next.add(username);
      return next;
    });
  }

  function selectAll() {
    setSelected(new Set((list?.chats || []).map((chat) => chat.username)));
  }

  function clearAll() {
    setSelected(new Set());
  }

  async function readSelected() {
    if (busy || !list) return;
    if (selected.size === 0) {
      setError('请至少选择一个要导入的聊天。');
      return;
    }
    if (rangeMode === 'custom' && startKey > endKey) {
      setError('开始日期不能晚于结束日期。');
      return;
    }
    const { startMs, endMs } = rangeFromMode(rangeMode, startKey, endKey);
    if (startMs > endMs) {
      setError('开始日期不能晚于结束日期。');
      return;
    }
    setBusy(true);
    setError('');
    const seq = ++requestSeq.current;
    try {
      const result = await window.shiyu.pickImportFile('wechat', {
        startMs,
        endMs,
        chatUsernames: [...selected],
      });
      if (seq !== requestSeq.current) return;
      if (!result.canceled && result.preview) {
        onPreview(result.preview);
      }
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
    } finally {
      if (seq === requestSeq.current) setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    requestSeq.current += 1;
    onClose();
  }

  const selectedCount = selected.size;
  const totalCount = list?.chats.length || 0;
  const allSelected = totalCount > 0 && selectedCount === totalCount;

  return (
    <Modal
      open={open}
      title="从本机微信读取"
      subtitle="选择时间范围和要导入的人或群，先显示预览，再确认导入"
      icon={<MessageSquareText size={18} />}
      width={760}
      onClose={close}
      footer={
        <>
          <div className="import-footer-note">只在这台电脑上读取微信数据库，不会上传</div>
          <div className="modal-footer-actions">
            <button className="btn secondary" onClick={close} disabled={busy}>取消</button>
            <button className="btn primary" onClick={readSelected} disabled={loading || busy || selectedCount === 0}>
              {busy ? <span className="spinner" /> : <MessageSquareText size={15} />}
              {busy ? '正在读取并解析…' : '读取并预览'}
            </button>
          </div>
        </>
      }
    >
      <div className="wx-import-options">
        {loading && (
          <div className="wx-scan-state">
            <span className="spinner" />
            <strong>正在扫描本机微信里的聊天</strong>
            <span>{window.shiyu.platform === 'darwin' ? 'macOS 首次使用请先按 docs/SHIYU-1.3.md 完成一次微信密钥初始化；之后可直接读取。' : '第一次需要从运行中的微信读取数据库密钥，大约几秒钟。'}</span>
          </div>
        )}

        {!loading && error && !list && (
          <div className="inline-alert error">
            <AlertTriangle size={16} />
            <div><strong>没有读到本机微信聊天</strong><span>{error}</span></div>
            <button className="text-btn" onClick={() => setScanNonce((n) => n + 1)}>重新扫描</button>
          </div>
        )}

        {!loading && list && (
          <>
            <div className="wx-import-block">
              <div className="wx-block-head">
                <strong>时间范围</strong>
                <span>{list.accountName.replace(/_[0-9a-f]{4}$/i, '')} · {totalCount} 个聊天</span>
              </div>
              <div className="segmented wx-range-tabs" role="group" aria-label="导入时间范围">
                {RANGES.map((range) => (
                  <button
                    key={range.value}
                    type="button"
                    className={rangeMode === range.value ? 'active' : ''}
                    onClick={() => setRangeMode(range.value)}
                  >
                    {range.label}
                  </button>
                ))}
              </div>
              {rangeMode === 'custom' && (
                <div className="wx-range-dates">
                  <div className="field compact"><span>开始日期</span><DateField value={startKey} max={endKey} ariaLabel="开始日期" onChange={setStartKey} /></div>
                  <span className="wx-range-dash">至</span>
                  <div className="field compact"><span>结束日期</span><DateField value={endKey} min={startKey} ariaLabel="结束日期" onChange={setEndKey} /></div>
                </div>
              )}
              {rangeMode === 'all' && (
                <p className="wx-range-warn"><AlertTriangle size={13} /> 全部历史可能包含几万到几十万条消息，读取和保存会慢一些。建议先选需要的聊天，或分几次导入。</p>
              )}
            </div>
            <p className="wx-media-note">图片、语音、视频目前只保留文字占位，原图不会随本机微信导入复制；需要查看原图，请导入包含媒体的导出文件。</p>

            <div className="wx-import-block">
              <div className="wx-block-head">
                <div className="wx-chat-pick-title">
                  <strong>选择聊天</strong>
                  <span>已选 {selectedCount} / {totalCount}</span>
                </div>
                <div className="wx-chat-pick-actions">
                  <button type="button" className="text-btn" onClick={selectAll} disabled={allSelected}>全选</button>
                  <button type="button" className="text-btn" onClick={clearAll} disabled={selectedCount === 0}>清空</button>
                </div>
              </div>
              <div className="wx-chat-search">
                <Search size={14} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索联系人、群名或账号"
                  aria-label="搜索聊天"
                />
              </div>
              <div className="wx-chat-pick-list" role="group" aria-label="选择要导入的聊天">
                {filtered.map((chat) => {
                  const checked = selected.has(chat.username);
                  return (
                    <button
                      key={chat.username}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      className={cx('wx-chat-pick-row', checked && 'is-checked')}
                      onClick={() => toggle(chat.username)}
                    >
                      <span className="wx-chat-pick-check">{checked && <Check size={13} />}</span>
                      <span className="wx-chat-pick-avatar">{chat.kind === 'group' ? <UsersRound size={15} /> : chat.name.slice(0, 1)}</span>
                      <span className="wx-chat-pick-main">
                        <strong>{chat.name}</strong>
                        <small>{chat.kind === 'group' ? '群聊' : '私聊'}{chat.end ? ` · 最近 ${formatDateTime(chat.end)}` : ''}</small>
                      </span>
                    </button>
                  );
                })}
                {filtered.length === 0 && (
                  <div className="wx-chat-pick-empty">
                    {totalCount === 0 ? '没有从微信索引里找到可导入的聊天。' : '没有找到匹配的聊天。'}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {!loading && list && error && (
          <div className="inline-alert error compact">
            <AlertTriangle size={15} />
            <div><strong>没有读取成功</strong><span>{error}</span></div>
          </div>
        )}
      </div>
    </Modal>
  );
}
