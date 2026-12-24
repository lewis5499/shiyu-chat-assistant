import { useMemo, useState } from 'react';
import {
  Archive,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Link2,
  MapPin,
  MessageSquareText,
  Mic,
  Music,
  PackageCheck,
  Paperclip,
  ShieldCheck,
  Smile,
  Sparkles,
  Upload,
  Video,
} from 'lucide-react';
import { useApp } from '../context';
import { EmptyState, cx, formatBytes } from '../components';
import { DateField, SelectMenu } from '../controls';
import { addDaysKey, fromDateKey, resolveScope, scopeOptions, startOfDay, toDateKey } from '../../shared/periods';
import type { MessageType } from '../../shared/types';

const CATEGORIES: { type: MessageType; label: string; folder: string; desc: string; icon: typeof FileText; color: string }[] = [
  { type: 'text', label: '文字记录', folder: '01_文字记录', desc: '按会话与日期完整归档', icon: MessageSquareText, color: '#3678ee' },
  { type: 'image', label: '图片', folder: '02_图片', desc: '原图 + 图片记录', icon: ImageIcon, color: '#2b8a78' },
  { type: 'voice', label: '语音', folder: '03_语音', desc: '原始语音文件', icon: Mic, color: '#b07730' },
  { type: 'video', label: '视频', folder: '04_视频', desc: '原始视频文件', icon: Video, color: '#8b64c4' },
  { type: 'file', label: '文件', folder: '05_文件', desc: '文档、表格等附件', icon: Paperclip, color: '#4a7a9c' },
  { type: 'sticker', label: '表情', folder: '06_表情', desc: '表情图片与贴纸', icon: Smile, color: '#bd7b44' },
  { type: 'link', label: '链接', folder: '07_链接', desc: '链接地址与原消息', icon: Link2, color: '#3b82b7' },
  { type: 'location', label: '位置', folder: '08_位置', desc: '位置名称与原消息', icon: MapPin, color: '#b25c6d' },
  { type: 'system', label: '系统消息', folder: '09_系统消息', desc: '入群、撤回等提示', icon: Info, color: '#71839a' },
  { type: 'other', label: '其他', folder: '10_其他', desc: '未分类记录', icon: Archive, color: '#8b95a6' },
];

type RangeMode = 'all' | '30' | 'custom';

export default function ExportPage() {
  const app = useApp();
  const { workspace, refresh, toast, navigate, openImport, openWechatImport, openBatchImport, importing, settings } = app;
  const todayKey = toDateKey(Date.now());
  const [scopeKey, setScopeKey] = useState('all');
  const [rangeMode, setRangeMode] = useState<RangeMode>('all');
  const [startKey, setStartKey] = useState(toDateKey(Date.now() - 30 * 86400000));
  const [endKey, setEndKey] = useState(todayKey);
  const [busy, setBusy] = useState(false);

  const scopes = useMemo(() => scopeOptions(workspace.chats), [workspace.chats]);
  const scope = resolveScope(scopeKey, workspace.chats);
  const chatIds = scope.chatIds === null ? workspace.chats.map((c) => c.id) : scope.chatIds;
  const range = useMemo(() => {
    if (rangeMode === 'all') return { start: undefined as number | undefined, end: undefined as number | undefined, label: '全部时间' };
    if (rangeMode === '30') {
      const s = startOfDay(Date.now() - 29 * 86400000);
      return { start: s, end: startOfDay(Date.now() + 86400000), label: '最近 30 天' };
    }
    let sKey = startKey;
    let eKey = endKey;
    if (fromDateKey(sKey).getTime() > fromDateKey(eKey).getTime()) [sKey, eKey] = [eKey, sKey];
    const s = fromDateKey(sKey).getTime();
    const e = fromDateKey(eKey);
    e.setDate(e.getDate() + 1);
    return { start: s, end: e.getTime(), label: `${sKey} 至 ${eKey}` };
  }, [rangeMode, startKey, endKey]);
  const messages = useMemo(
    () => workspace.messages.filter((m) => chatIds.includes(m.chatId) && (range.start === undefined || m.timestamp >= range.start) && (range.end === undefined || m.timestamp < range.end)),
    [workspace.messages, chatIds.join('|'), range.start, range.end],
  );
  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of messages) counts[m.type] = (counts[m.type] || 0) + 1;
    return counts;
  }, [messages]);
  const mediaCount = messages.filter((m) => ['image', 'voice', 'video', 'file', 'sticker'].includes(m.type)).length;
  const scopeLabel = `${scope.label} · ${range.label}`;

  async function exportArchive(all = false) {
    if (busy) return;
    setBusy(true);
    try {
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
      const res = await window.shiyu.createArchive(
        all
          ? { chatIds: null, includeMedia: true, includeReports: true, scopeLabel: '所有聊天 · 全部时间', defaultFileName: `拾语归档_完整备份_${stamp}.zip` }
          : {
              chatIds: scope.chatIds,
              start: range.start,
              end: range.end,
              includeMedia: true,
              includeReports: false,
              scopeLabel,
              defaultFileName: `拾语归档_${scope.key === 'all' ? '所有聊天' : '所选聊天'}_${stamp}.zip`,
            },
      );
      if (res.canceled || !res.record) return;
      await refresh();
      toast(`已导出 ${res.record.messageCount} 条消息和 ${res.record.mediaCount} 个附件，文件大小 ${formatBytes(res.record.size)}。`, 'success');
    } catch (error) {
      toast(`导出没有成功：${(error as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>导出与导入</h1>
        </div>
        <div className="page-actions">
          <button className="btn secondary" onClick={openWechatImport} disabled={importing}>
            {importing ? <span className="spinner" /> : <MessageSquareText size={15} />} {importing ? '正在读取…' : '从本机微信读取'}
          </button>
          <button className="btn secondary" onClick={openBatchImport} disabled={importing}>
            {importing ? <span className="spinner" /> : <MessageSquareText size={15} />} {importing ? '正在读取…' : '批量导入'}
          </button>
          <button className="btn secondary" onClick={openImport} disabled={importing}><Upload size={15} /> 选择文件</button>
          <button className="btn primary" onClick={() => exportArchive(true)} disabled={busy || workspace.messages.length === 0}>
            {busy ? <span className="spinner" /> : <Download size={15} />}
            {busy ? '正在打包…' : '导出全部聊天记录'}
          </button>
        </div>
      </div>

      <div className="page-body">
        {workspace.demo && (
          <div className="inline-alert demo">
            <Sparkles size={15} />
            <div>
              <strong>示例工作区</strong>
              <span>以下内容为虚构示例。</span>
            </div>
            <button className="text-btn" onClick={() => navigate('settings')}>前往设置管理数据 <ArrowRight size={13} /></button>
          </div>
        )}

        <section className="card export-config-card">
          <div className="export-config-grid">
            <label className="field">
              <span>聊天范围</span>
              <SelectMenu value={scopeKey} options={scopes.map((s) => ({ value: s.key, label: s.label }))} ariaLabel="聊天范围" onChange={setScopeKey} />
            </label>
            <div className="field">
              <span>时间范围</span>
              <div className="segmented export-range-tabs">
                {([['all', '全部时间'], ['30', '最近 30 天'], ['custom', '自定义']] as [RangeMode, string][]).map(([key, label]) => (
                  <button key={key} className={rangeMode === key ? 'active' : ''} onClick={() => setRangeMode(key)}>{label}</button>
                ))}
              </div>
            </div>
            {rangeMode === 'custom' && (
              <div className="export-custom-range">
                <div className="field compact"><span>开始日期</span><DateField value={startKey} max={endKey} ariaLabel="开始日期" onChange={setStartKey} /></div>
                <span>—</span>
                <div className="field compact"><span>结束日期</span><DateField value={endKey} min={startKey} ariaLabel="结束日期" onChange={setEndKey} /></div>
              </div>
            )}
            <div className="export-config-summary">
              <span>将要导出</span>
              <strong>{messages.length} 条消息</strong>
              <small>{new Set(messages.map((m) => m.chatId)).size} 个聊天，{mediaCount} 个图片、语音等附件</small>
            </div>
          </div>
          <div className="export-config-foot">
            <span><ShieldCheck size={13} /> 范围导出不含全局报告和工作台账</span>
            <div>
              <button className="btn secondary small" onClick={() => setScopeKey('all')} disabled={scopeKey === 'all'}>重置聊天范围</button>
              <button className="btn primary" onClick={() => exportArchive(false)} disabled={busy || messages.length === 0}>
                {busy ? <span className="spinner" /> : <Download size={14} />} 导出所选范围
              </button>
            </div>
          </div>
        </section>

        <section>
          <div className="section-line-head">
            <div><h3>导出的内容</h3></div>
            <span className="muted-hint">共 {messages.length} 条消息</span>
          </div>
          <div className="category-grid">
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const count = typeCounts[cat.type] || 0;
              return (
                <div className={cx('category-tile', count === 0 && 'is-empty')} key={cat.type} style={{ '--cat-color': cat.color } as React.CSSProperties}>
                  <div className="category-tile-top">
                    <span className="category-tile-icon"><Icon size={17} /></span>
                    <span className="category-tile-count">{count}</span>
                  </div>
                  <strong>{cat.label}</strong>
                  <span className="category-folder"><Folder size={11} /> {cat.folder}/</span>
                </div>
              );
            })}
          </div>
        </section>

        <div className="export-bottom-grid">
          <div className="export-side-stack">
            {workspace.exports.length > 0 && (
              <section className="card recent-exports-card">
              <div className="card-head">
                <div><h3>最近导出</h3></div>
                <HistoryIcon count={workspace.exports.length} />
              </div>
              <div className="export-record-list">
                {workspace.exports.slice(0, 3).map((r) => (
                    <div className="export-record" key={r.id}>
                      <span className="export-record-icon"><FileArchive size={16} /></span>
                      <div className="export-record-main">
                        <strong>{r.fileName}</strong>
                        <span>{r.messageCount} 条消息 · {r.mediaCount} 个附件 · {formatBytes(r.size)}</span>
                        <small>{r.scopeLabel} · {new Date(r.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</small>
                      </div>
                      <button className="icon-btn border" title="在文件夹中显示" onClick={() => window.shiyu.revealPath(r.path).catch((e) => toast((e as Error).message, 'error'))}><FolderOpen size={14} /></button>
                    </div>
                  ))}
              </div>
              </section>
            )}

            <section className="card import-card">
              <div className="import-card-icon"><Upload size={20} /></div>
              <div className="import-card-main">
                <h3>从本机微信读取，或导入导出文件</h3>
                <p>按时间范围和会话直接读取这台电脑上的微信 4.x 数据库（Windows / macOS）；也可以批量选择 QQ、微信等工具导出的文件，或用「选择文件」恢复拾语归档 ZIP。</p>
                <div className="format-badges">
                  <span>本机微信 4.x</span><span>TSV</span><span>拾语归档 ZIP</span><span>ChatLab JSON / JSONL</span><span>QQ Chat Exporter JSON</span><span>TXT</span><span>CSV</span><span>HTML</span>
                </div>
                <div className="import-card-actions">
                  <button className="btn primary small" onClick={openWechatImport} disabled={importing}>
                    {importing ? <span className="spinner" /> : <MessageSquareText size={13} />} {importing ? '正在读取微信…' : '从本机微信读取'}
                  </button>
                  <button className="btn secondary small" onClick={openBatchImport} disabled={importing}>
                    {importing ? <span className="spinner" /> : <MessageSquareText size={13} />} {importing ? '正在解析…' : '批量导入'}
                  </button>
                  <button className="btn secondary small" onClick={openImport} disabled={importing}><Upload size={13} /> 选择文件</button>
                </div>
              </div>
            </section>
          </div>
        </div>

        {workspace.messages.length === 0 && (
          <div className="card"><EmptyState icon={<Archive size={24} />} title="还没有可以导出的聊天记录" action={
            <div className="import-card-actions">
              <button className="btn primary" onClick={openWechatImport} disabled={importing}><MessageSquareText size={15} /> 从本机微信读取</button>
              <button className="btn secondary" onClick={openBatchImport} disabled={importing}><MessageSquareText size={15} /> 批量导入</button>
              <button className="btn secondary" onClick={openImport} disabled={importing}><Upload size={15} /> 选择文件</button>
            </div>
          } /></div>
        )}
      </div>
    </>
  );
}

function HistoryIcon({ count }: { count: number }) {
  return <span className="history-count"><Clock3 size={12} /> {count} 次</span>;
}
