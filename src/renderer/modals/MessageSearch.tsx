import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Search, ArrowUpRight } from 'lucide-react';
import { formatFullDateTime, fromDateKey, endOfDay } from '../../shared/periods';
import type { Message } from '../../shared/types';
import { useApp } from '../context';
import { Modal, MessageTypeBadge } from '../components';

export default function MessageSearch({ close }: { close: () => void }) {
  const { workspace, navigate } = useApp();
  const [query, setQuery] = useState('');
  const [chatId, setChatId] = useState('');
  const [sender, setSender] = useState('');
  const [kind, setKind] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [cap, setCap] = useState(40);
  const needle = useDeferredValue(query.trim().toLowerCase());
  const from = useDeferredValue(sender.trim().toLowerCase());
  const chats = useMemo(() => new Map(workspace.chats.map(c => [c.id, c])), [workspace.chats]);
  useEffect(() => setCap(40), [chatId, needle, from, kind, start, end]);
  const results = useMemo(() => {
    const tokens = needle.split(/\s+/).filter(Boolean);
    const begin = start ? fromDateKey(start).getTime() : 0;
    const until = end ? endOfDay(fromDateKey(end)) : Infinity;
    const list: Message[] = [];
    let count = 0;
    for (let i = workspace.messages.length - 1; i >= 0; --i) {
      const m = workspace.messages[i];
      if ((chatId && m.chatId !== chatId) || (kind && m.type !== kind) || m.timestamp < begin || m.timestamp > until) continue;
      if (from && !(m.senderName + (m.isSelf ? ' 我 ' + workspace.selfName : '')).toLowerCase().includes(from)) continue;
      if (tokens.length) {
        const content = [m.text, m.mediaName, m.url, m.quotedText].join(' ').toLowerCase();
        if (!tokens.every(word => content.includes(word))) continue;
      }
      if (list.length < cap) list.push(m);
      count++;
    }
    return { list, count };
  }, [workspace, needle, from, chatId, kind, start, end, cap]);
  function locate(m: Message) {
    navigate('chats', { chatId: m.chatId, focusMessageId: m.id });
    close();
  }
  function snippet(m: Message) {
    const s = [m.text, m.mediaName, m.url, m.quotedText].filter(Boolean).join(' · ');
    const token = needle.split(/\s+/)[0];
    const index = token ? s.toLowerCase().indexOf(token) : -1;
    if (index < 0) return s.slice(0, 180);
    return <>{index > 46 && '…'}{s.slice(Math.max(0, index - 46), index)}<mark>{s.slice(index, index + token.length)}</mark>{s.slice(index + token.length, index + token.length + 120)}</>;
  }
  return <Modal open title="搜索聊天记录" subtitle="本机检索 · 用空格分隔多个关键词，点击结果定位原文" icon={<Search size={17}/>} width={780} onClose={close}>
    <div className="sy-find">
      <label className="sy-query"><Search size={16}/><input autoFocus type="search" aria-label="搜索全部消息" placeholder="输入消息内容、附件名或网址" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && results.list[0] && needle === query.trim().toLowerCase()) locate(results.list[0]);
      }}/></label>
      <div className="sy-scope">
        <select value={chatId} aria-label="选择会话" onChange={e => setChatId(e.target.value)}>
          <option value="">所有会话</option>
          {workspace.chats.map(c => <option key={c.id} value={c.id}>{c.name}{c.sourceUsername ? ' · ' + c.sourceUsername : ''}</option>)}
        </select>
        <input aria-label="发送者" placeholder="发送者" value={sender} onChange={e => setSender(e.target.value)}/>
        <select value={kind} aria-label="消息类型" onChange={e => setKind(e.target.value)}>
          <option value="">所有类型</option>
          {Object.entries({ text: '文字', image: '图片', voice: '语音', video: '视频', file: '文件', link: '链接', location: '位置', sticker: '表情', system: '系统消息', other: '其他' }).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <input type="date" aria-label="起始日期" value={start} max={end} onChange={e => setStart(e.target.value)}/>
        <input type="date" aria-label="结束日期" value={end} min={start} onChange={e => setEnd(e.target.value)}/>
      </div>
      <div className="sy-result-count"><span>{start && end && start > end ? '开始日期不能晚于结束日期' : '找到 ' + results.count + ' 条 · 新消息优先'}</span>
        <button className="text-btn" onClick={() => {setQuery(''); setSender(''); setKind(''); setChatId(''); setStart(''); setEnd('');}}>清空条件</button></div>
      <div className="sy-results" key={[chatId, needle, from, kind, start, end].join('|')}>
        {results.list.map(m => <button type="button" className="sy-hit" key={m.id} onClick={() => locate(m)}>
          <span><b>{chats.get(m.chatId)?.name}</b><span>{m.senderName}</span><MessageTypeBadge type={m.type} small/><time>{formatFullDateTime(m.timestamp)}</time><ArrowUpRight size={14}/></span>
          <p>{snippet(m)}</p>
        </button>)}
        {!results.count && <p className="muted-hint">没有匹配消息。可以缩短关键词或放宽日期范围。</p>}
        {results.count > cap && <button className="btn secondary small" onClick={() => setCap(cap + 40)}>显示更多结果</button>}
      </div>
    </div>
  </Modal>;
}
