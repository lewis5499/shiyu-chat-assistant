import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  LockKeyhole,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context';
import { contextDeltaMessages } from '../../shared/coverage';
import { Avatar, PlatformBadge, cx } from '../components';
import { formatDateTime, formatRelativeTime, toDateKey } from '../../shared/periods';
import type { Chat } from '../../shared/types';

type SidebarFilter = 'all' | 'work' | 'personal';

function previewOf(type: string, text: string): string {
  if (type === 'text') return text || '（无文字）';
  const labels: Record<string, string> = { image: '[图片]', voice: '[语音]', video: '[视频]', file: '[文件]', link: '[链接]', sticker: '[表情]', location: '[位置]', system: '[系统消息]', other: '[消息]' };
  return `${labels[type] || '[消息]'} ${text && text !== `[${type}]` ? text : ''}`.trim();
}

function timeLabel(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export default function Sidebar() {
  const { workspace, activeChatId, navigate, currentPage } = useApp();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const derived = useMemo(() => {
    const lastByChat = new Map<string, (typeof workspace.messages)[number]>();
    const countByChat = new Map<string, number>();
    const grouped = new Map<string, typeof workspace.messages>();
    const pendingByChat = new Map<string, number>();
    for (const m of workspace.messages) {
      if (!grouped.has(m.chatId)) grouped.set(m.chatId, []);
      grouped.get(m.chatId)!.push(m);
      const prev = lastByChat.get(m.chatId);
      if (!prev || m.timestamp > prev.timestamp) lastByChat.set(m.chatId, m);
      countByChat.set(m.chatId, (countByChat.get(m.chatId) || 0) + 1);
    }
    for (const c of workspace.chats) {
      const ctx = workspace.contexts[c.id];
      const total = countByChat.get(c.id) || 0;
      if (!ctx?.initialComplete) pendingByChat.set(c.id, total);
      else pendingByChat.set(c.id, contextDeltaMessages(grouped.get(c.id) || [], ctx).length);
    }
    return { lastByChat, countByChat, pendingByChat };
  }, [workspace.messages, workspace.chats, workspace.contexts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return workspace.chats
      .filter((c) => (filter === 'all' ? true : filter === 'work' ? c.category !== 'personal' : c.category === 'personal'))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q))
      .sort((a, b) => (derived.lastByChat.get(b.id)?.timestamp || 0) - (derived.lastByChat.get(a.id)?.timestamp || 0));
  }, [workspace.chats, query, filter, derived.lastByChat]);

  const groups: { key: 'work' | 'personal'; label: string; items: Chat[] }[] = [
    { key: 'work', label: '工作', items: filtered.filter((c) => c.category !== 'personal') },
    { key: 'personal', label: '私人', items: filtered.filter((c) => c.category === 'personal') },
  ];
  const pendingTotal = [...derived.pendingByChat.values()].reduce((s, n) => s + n, 0);

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <div className="workspace-block">
          <div className="workspace-mark"><span>拾</span></div>
          <div className="workspace-meta">
            <div className="workspace-name-row">
              <strong>{workspace.demo ? '星云 2.0 项目' : '我的聊天记录'}</strong>
            {workspace.demo && <span className="demo-badge">示例</span>}
            </div>
            <span>{workspace.chats.length} 个聊天 · {workspace.messages.length.toLocaleString('zh-CN')} 条消息</span>
          </div>
        </div>
        <div className="sidebar-search search-box">
          <Search size={14} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索聊天对象…" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="清空搜索"><X size={13} /></button>}
        </div>
        <div className="sidebar-filter segmented">
            {([['all', '全部'], ['work', '工作'], ['personal', '私人']] as [SidebarFilter, string][]).map(([key, label]) => (
            <button key={key} className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="sidebar-list">
        {filtered.length === 0 && (
          <div className="sidebar-empty">
            <Search size={18} />
            <span>{workspace.chats.length === 0 ? '还没有聊天记录' : '没有找到相关聊天'}</span>
            {workspace.chats.length === 0 && <button className="btn secondary small" onClick={() => navigate('export')}><Upload size={12} /> 导入聊天记录</button>}
          </div>
        )}
        {groups.map((group) => {
          if (group.items.length === 0) return null;
          const isCollapsed = !!collapsed[group.key];
          return (
            <div className="sidebar-group" key={group.key}>
              <button type="button" className="sidebar-group-head" onClick={() => setCollapsed((c) => ({ ...c, [group.key]: !c[group.key] }))}>
                {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                <span>{group.label}</span>
                <small>{group.items.length}</small>
              </button>
              {!isCollapsed && (
                <div className="sidebar-group-body">
                  {group.items.map((chat) => {
                    const last = derived.lastByChat.get(chat.id);
                    const pending = derived.pendingByChat.get(chat.id) || 0;
                    const active = chat.id === activeChatId && currentPage === 'chats';
                    return (
                      <button
                        type="button"
                        key={chat.id}
                        className={cx('chat-row', active && 'active')}
                        onClick={() => navigate('chats', { chatId: chat.id })}
                        title={`${chat.name} · ${chat.description || ''}`}
                      >
                        <Avatar name={chat.name} chat={chat} size="sm" />
                        <span className="chat-row-main">
                          <span className="chat-row-top">
                            <strong>{chat.name}</strong>
                            <PlatformBadge platform={chat.platform} />
                            {pending > 0 && <span className="pending-count" title={`${pending} 条消息还没有总结`}>{pending}</span>}
                            <time>{last ? timeLabel(last.timestamp) : ''}</time>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="sidebar-bottom">
        <button className="sidebar-local-card" onClick={() => navigate('settings')}>
          <span className="local-card-icon"><ShieldCheck size={16} /></span>
          <span className="local-card-text">
            <strong>数据保存在本机</strong>
            <small>使用 AI 功能时才会发送相关文本</small>
          </span>
          <LockKeyhole size={12} />
        </button>
      </div>
    </aside>
  );
}

void formatDateTime;
void formatRelativeTime;
void Sparkles;
void toDateKey;
