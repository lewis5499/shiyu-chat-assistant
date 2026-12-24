import { useEffect, useMemo, type CSSProperties, type ReactNode } from 'react';
import {
  Check,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Info,
  Link2,
  MapPin,
  MessageCircle,
  Mic,
  Paperclip,
  Smile,
  Sparkles,
  X,
} from 'lucide-react';
import type { Chat, Engine, Highlight, KeyPoint, Message, MessageType, Platform, ProgressItem, TaskStatus } from '../shared/types';
import { formatDateTime, formatRelativeTime } from '../shared/periods';
import { ENGINE_LABEL, STATUS_LABEL } from '../shared/reportFormat';
import { useApp } from './context';

export function cx(...values: (string | false | null | undefined)[]): string {
  return values.filter(Boolean).join(' ');
}

export function getInitials(name: string): string {
  const clean = name.replace(/\s+/g, '');
  if (!clean) return '拾';
  if (/^[\u4e00-\u9fa5]/.test(clean)) return clean.slice(0, 1);
  return clean.slice(0, 2).toUpperCase();
}

export function Avatar({
  name,
  color,
  size = 'md',
  chat,
}: {
  name: string;
  color?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  chat?: Chat;
}) {
  const resolved = color || chat?.color || '#3678ee';
  return (
    <span
      className={cx('avatar', `avatar-${size}`)}
      style={{ '--avatar-color': resolved } as CSSProperties}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}

export function PlatformBadge({ platform }: { platform: Platform }) {
  if (platform === 'other') return null;
  return (
    <span className={cx('platform-badge', platform === 'qq' ? 'platform-qq' : 'platform-wechat')}>
      {platform === 'qq' ? 'QQ' : '微信'}
    </span>
  );
}

export function StatusPill({ status }: { status: TaskStatus }) {
  return <span className={cx('status-pill', `status-${status}`)}>{STATUS_LABEL[status] || status}</span>;
}

export function EngineBadge({ engine, model, provider }: { engine: Engine; model?: string; provider?: 'deepseek' | 'ollama' }) {
  const label = engine === 'deepseek'
    ? (provider === 'ollama'
        ? `本机 Ollama${model ? ` · ${model}` : ''}`
        : (model && model !== 'deepseek-flash' ? `DeepSeek · ${model}` : 'DeepSeek'))
    : '本地分析';
  return (
    <span className={cx('engine-badge', engine === 'deepseek' ? 'engine-ai' : 'engine-local')}>
      {engine === 'deepseek' ? <Sparkles size={11} /> : <span className="engine-dot" />}
      {label}
    </span>
  );
}

const TYPE_ICON: Record<MessageType, typeof MessageCircle> = {
  text: MessageCircle,
  image: ImageIcon,
  voice: Mic,
  video: ImageIcon,
  file: Paperclip,
  link: Link2,
  sticker: Smile,
  location: MapPin,
  system: Info,
  other: FileText,
};

export function MessageTypeBadge({ type, small = false }: { type: MessageType; small?: boolean }) {
  const Icon = TYPE_ICON[type] || FileText;
  const label: Record<MessageType, string> = {
    text: '文字', image: '图片', voice: '语音', video: '视频', file: '文件', link: '链接',
    sticker: '表情', location: '位置', system: '系统', other: '其他',
  };
  return (
    <span className={cx('type-badge', small && 'type-badge-small')}>
      <Icon size={small ? 11 : 12} />
      {label[type]}
    </span>
  );
}

export function EvidenceChip({ id, label }: { id: string; label?: string }) {
  const { openEvidence } = useApp();
  return (
    <button type="button" className="evidence-chip" onClick={() => openEvidence(id)} title="查看原始消息">
      <FileText size={11} />
      {label || '查看原文'}
    </button>
  );
}

function shortId(id: string): string {
  const raw = id.replace(/^m_seed_/, '');
  return raw.slice(-4).toUpperCase();
}

export function Modal({
  open,
  title,
  subtitle,
  icon,
  width = 620,
  onClose,
  children,
  footer,
  bodyClass,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  width?: number;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  bodyClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-header">
          <div className="modal-title-wrap">
            {icon && <span className="modal-icon">{icon}</span>}
            <div>
              <h2>{title}</h2>
              {subtitle && <p>{subtitle}</p>}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={17} />
          </button>
        </header>
        <div className={cx('modal-body', bodyClass)}>{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </section>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cx('empty-state', compact && 'empty-compact')}>
      <div className="empty-icon">{icon || <Sparkles size={22} />}</div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function Sparkline({
  values,
  color = 'var(--accent)',
  width = 110,
  height = 32,
  fill = true,
}: {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
  fill?: boolean;
}) {
  if (values.length === 0) return <svg width={width} height={height} aria-hidden="true" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pad = 3;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  const points = values.map((v, i) => [pad + i * step, height - pad - ((v - min) / span) * (height - pad * 2)] as const);
  const path = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${path} L${points[points.length - 1][0].toFixed(1)},${height} L${points[0][0].toFixed(1)},${height} Z`;
  const gid = `spark-${Math.abs(values.reduce((s, v) => s + v, 0)) % 9973}-${values.length}`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="sparkline" aria-hidden="true">
      {fill && (
        <>
          <defs>
            <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.2" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gid})`} />
        </>
      )}
      <path d={path} fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r="2.3" fill={color} />
    </svg>
  );
}

export function ProgressRing({ value, size = 66, label }: { value: number; size?: number; label?: string }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth="5" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={`${(clamped / 100) * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="ring-value">{label ?? clamped}</span>
    </div>
  );
}

export function KeyPointCard({
  point,
  onEvidence,
  compact = false,
  onOpen,
}: {
  point: KeyPoint;
  onEvidence?: (id: string) => void;
  compact?: boolean;
  /** When supplied, the whole card opens a larger detail view. */
  onOpen?: () => void;
}) {
  const { openEvidence } = useApp();
  const click = onEvidence || openEvidence;
  const openOnKey = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen?.(); }
  };
  return (
    <article
      className={cx('keypoint-card', compact && 'keypoint-compact', onOpen && 'keypoint-open')}
      onClick={onOpen}
      onKeyDown={onOpen ? openOnKey : undefined}
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      title={onOpen ? '点击查看完整要点与依据' : undefined}
    >
      <div className="keypoint-top">
        <span className={cx('category-pill', `cat-${point.category}`)}>{point.category}</span>
        {point.isNew && <span className="new-dot-label">新</span>}
        <span className={cx('importance-dot', `importance-${point.importance}`)} title={`重要度：${{ high: '高', medium: '中', low: '低' }[point.importance]}`} />
      </div>
      <h4>{point.title}</h4>
      <p>{point.detail}</p>
      <div className="keypoint-evidence">
        {point.evidenceIds.slice(0, 2).map((id) => (
          <button key={id} className="evidence-chip" onClick={(event) => { event.stopPropagation(); click(id); }} title="查看原始消息">
            <FileText size={11} /> 原文
          </button>
        ))}
      </div>
    </article>
  );
}

export function ProgressRow({ item }: { item: ProgressItem }) {
  const { openEvidence } = useApp();
  return (
    <div className="progress-row">
      <span className={cx('progress-marker', `marker-${item.status}`)}>
        {item.status === 'done' ? <Check size={12} /> : item.status === 'blocked' ? '!' : item.status === 'doing' ? '·' : '○'}
      </span>
      <div className="progress-main">
        <div className="progress-title-row">
          <strong>{item.title}</strong>
          <StatusPill status={item.status} />
          {item.isNew && <span className="new-dot-label">新</span>}
        </div>
        <p>{item.detail}</p>
        <div className="progress-meta">
          {item.owner && <span>{item.owner}</span>}
          {item.dueLabel && <span>截止 {item.dueLabel}</span>}
          {item.project && <span>{item.project}</span>}
          {item.evidenceIds.slice(0, 2).map((id) => (
            <button key={id} className="evidence-inline" onClick={() => openEvidence(id)}>
              <FileText size={11} /> 原文
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function HighlightCard({ item }: { item: Highlight }) {
  const { openEvidence } = useApp();
  return (
    <blockquote className="highlight-card">
      <div className="highlight-tag">{item.tag}</div>
      <p>“{item.text}”</p>
      <footer>
        <span>{item.senderName} · {formatDateTime(item.timestamp)}</span>
        <button type="button" className="text-btn" onClick={() => openEvidence(item.messageId)}>
          查看原文 <ChevronRight size={12} />
        </button>
      </footer>
    </blockquote>
  );
}

export function RichAnswer({
  text,
  citedIds,
  onCite,
}: {
  text: string;
  citedIds?: string[];
  onCite?: (messageId: string) => void;
}) {
  const lines = text.split(/\r?\n/);
  const renderInline = (line: string, key: string): ReactNode[] => {
    const parts = line.split(/(\*\*[^*]+\*\*|\[\d+\])/g);
    return parts.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong>;
      }
      const m = part.match(/^\[(\d+)\]$/);
      if (m) {
        const idx = Number(m[1]) - 1;
        const id = citedIds?.[idx];
        if (id && onCite) {
          return (
            <button key={`${key}-${i}`} type="button" className="cite-chip" onClick={() => onCite(id)} title="打开引用原文">
              {m[1]}
            </button>
          );
        }
        return <span key={`${key}-${i}`} className="cite-plain">[{m[1]}]</span>;
      }
      return <span key={`${key}-${i}`}>{part}</span>;
    });
  };
  return (
    <div className="rich-answer">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div className="answer-gap" key={`gap-${i}`} />;
        if (/^[•\-]\s+/.test(trimmed)) {
          return (
            <div className="answer-bullet" key={`line-${i}`}>
              <span className="bullet-dot" />
              <span>{renderInline(trimmed.replace(/^[•\-]\s+/, ''), `line-${i}`)}</span>
            </div>
          );
        }
        if (/^\d+[.、]\s*/.test(trimmed)) {
          return <p className="answer-numbered" key={`line-${i}`}>{renderInline(trimmed, `line-${i}`)}</p>;
        }
        if (/^#{1,3}\s+/.test(trimmed)) {
          return <h4 key={`line-${i}`}>{renderInline(trimmed.replace(/^#{1,3}\s+/, ''), `line-${i}`)}</h4>;
        }
        return <p key={`line-${i}`}>{renderInline(trimmed, `line-${i}`)}</p>;
      })}
    </div>
  );
}

export function TypeIcon({ type, size = 14 }: { type: MessageType; size?: number }) {
  const Icon = TYPE_ICON[type] || FileText;
  return <Icon size={size} />;
}

export function useChatMap() {
  const { workspace } = useApp();
  return useMemo(() => new Map(workspace.chats.map((c) => [c.id, c])), [workspace.chats]);
}

export function relativeTime(ts?: number): string {
  if (!ts) return '没有';
  return formatRelativeTime(ts);
}

export function prettyDuration(second?: number): string {
  if (!second && second !== 0) return '';
  const s = Math.round(second);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function engineLabel(engine: Engine): string {
  return ENGINE_LABEL[engine] || engine;
}
