import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Network, RefreshCw, Sparkles } from 'lucide-react';
import { useApp } from '../context';
import { EmptyState, EvidenceChip, cx } from '../components';
import type { ChatContext, ChatDigest, ChatMemoryMapDoc, MemoryMapNode } from '../../shared/types';
import { buildLocalMemoryMap } from '../../shared/memoryMap';

function countNodes(nodes: MemoryMapNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + countNodes(node.children || []), 0);
}

function MemoryNode({
  node,
  depth,
  expanded,
  toggle,
  usingAi,
  expandingId,
  onExpand,
}: {
  node: MemoryMapNode;
  depth: number;
  expanded: Set<string>;
  toggle: (id: string) => void;
  usingAi: boolean;
  expandingId: string | null;
  onExpand: (nodeId: string) => void;
}) {
  const hasChildren = !!node.children?.length;
  const open = expanded.has(node.id);
  return (
    <div className={cx('mm-node', `mm-depth-${Math.min(depth, 4)}`, open && 'open')}>
      <div className="mm-node-card">
        <button
          type="button"
          className={cx('mm-node-head', !hasChildren && 'leaf')}
          onClick={() => { if (hasChildren) toggle(node.id); }}
          aria-expanded={hasChildren ? open : undefined}
          title={hasChildren ? (open ? '收起这一支' : '展开这一支') : '叶子节点'}
        >
          <span className="mm-chevron">
            {hasChildren ? (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span className="mm-leaf-dot" />}
          </span>
          <span className="mm-node-title">{node.title}</span>
          {hasChildren && <span className="mm-child-count">{countNodes(node.children || [])}</span>}
        </button>
        {node.summary && <p className="mm-node-summary">{node.summary}</p>}
        {!!node.evidenceIds?.length && (
          <div className="mm-evidence">
            {node.evidenceIds.slice(0, 2).map((id) => <EvidenceChip key={id} id={id} />)}
          </div>
        )}
        {usingAi && !hasChildren && depth < 5 && (
          <button
            type="button"
            className="mm-ai-expand"
            onClick={() => onExpand(node.id)}
            disabled={!!expandingId}
            title="手动调用 AI 把这个节点再向下展开；会消耗 token"
          >
            {expandingId === node.id ? <span className="spinner" /> : <Sparkles size={12} />}
            {expandingId === node.id ? 'AI 正在展开这一支…' : 'AI 再展开这一支'}
          </button>
        )}
      </div>
      {hasChildren && open && (
        <div className="mm-children">
          {node.children!.map((child) => (
            <MemoryNode
              key={child.id}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              toggle={toggle}
              usingAi={usingAi}
              expandingId={expandingId}
              onExpand={onExpand}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function ChatMemoryMap({
  chatId,
  chatName,
  digests,
  context,
}: {
  chatId: string;
  chatName: string;
  digests: ChatDigest[];
  context: ChatContext | undefined;
}) {
  const { refresh, toast, settings } = useApp();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState(false);
  const [expandingId, setExpandingId] = useState<string | null>(null);

  const localMap = useMemo(() => buildLocalMemoryMap(chatName, context, digests), [chatName, context, digests]);
  const aiMap = context?.memoryMap;
  const map: ChatMemoryMapDoc = aiMap || localMap;
  const usingAi = !!aiMap;
  const mapKey = usingAi ? `ai:${chatId}:${aiMap!.generatedAt}` : `local:${chatId}:${digests.length}:${context?.updatedAt || 0}`;

  useEffect(() => {
    setExpanded(new Set(map.branches.map((branch) => branch.id)));
  }, [mapKey]);

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function generate() {
    if (generating || expandingId) return;
    setGenerating(true);
    try {
      await window.shiyu.generateChatMemoryMap({ chatId });
      await refresh();
      toast('已根据当前摘要和长期记忆生成细致导图（本次手动调用 AI）。', 'success');
    } catch (err) {
      toast(`没有生成导图：${(err as Error).message}`, 'error');
    } finally {
      setGenerating(false);
    }
  }

  async function expand(nodeId: string) {
    if (expandingId || generating) return;
    setExpandingId(nodeId);
    setExpanded((current) => new Set(current).add(nodeId));
    try {
      await window.shiyu.expandChatMemoryMapNode({ chatId, nodeId });
      await refresh();
    } catch (err) {
      toast(`没有展开成功：${(err as Error).message}`, 'error');
    } finally {
      setExpandingId(null);
    }
  }

  if (!context && digests.length === 0) {
    return (
      <div className="card">
        <EmptyState
          icon={<Network size={24} />}
          title="还没有可以整理的记忆"
          description="先在「聊天总结」里手动生成一次总结；有了摘要和长期记忆后，这里会先给出一份本地导图，也可以再让 AI 按时间、事件、关系、关于你、偏好、话题和跟进等维度生成更细的多层导图。"
        />
      </div>
    );
  }

  const total = countNodes(map.branches);
  return (
    <div className="memory-map">
      <div className="mm-toolbar">
        <div className="mm-toolbar-text">
          <span className="mini-caption"><Network size={12} /> 思维导图</span>
          <h3>{map.rootTitle}</h3>
          <p>
            {usingAi
              ? `AI 依据第 ${aiMap!.fromContextVersion ?? context?.version ?? 1} 版摘要与长期记忆整理 · ${formatTime(aiMap!.generatedAt)} · ${map.branches.length} 个维度 / ${total} 个节点`
              : `本地整理 · ${map.branches.length} 个维度 / ${total} 个节点 · 不调用 AI`}
          </p>
        </div>
        <div className="mm-toolbar-actions">
          <button type="button" className="btn secondary small" onClick={() => setExpanded(new Set())}>
            收起全部
          </button>
          <button
            type="button"
            className={cx('btn small', usingAi ? 'secondary' : 'primary')}
            onClick={generate}
            disabled={generating || !!expandingId}
            title="手动触发：调用 AI（DeepSeek 或本机 Ollama），按已有摘要和长期记忆生成更细的多层导图，会消耗 token；不会自动调用"
          >
            {generating ? <span className="spinner" /> : usingAi ? <RefreshCw size={13} /> : <Sparkles size={14} />}
            {generating ? 'AI 正在整理导图…' : usingAi ? 'AI 重新生成导图' : 'AI 生成细致导图'}
          </button>
        </div>
      </div>
      <div className="mm-note">
        {usingAi
          ? '点节点逐层展开/收起；带「AI 再展开这一支」的叶子节点会再手动调用一次 AI 补充更细的一层（消耗 token）。刚纠偏或新增总结后，可点「AI 重新生成导图」纳入最新内容。'
          : '这是从已有摘要、关于你和长期记忆本地整理的导图层级，点节点可以逐层展开。点「AI 生成细致导图」才会手动调用 AI，按时间主线、事件主线、人物与关系、关于你、偏好与习惯、话题脉络、后续跟进等维度重写为更细的多层导图（消耗 token）。'}
        {!settings.aiReady && ' 当前未配置可用的 AI（DeepSeek API Key 或本机 Ollama），AI 生成/展开不可用；本地导图仍可查看。'}
      </div>
      <div className="mm-branches">
        {map.branches.map((branch, index) => (
          <div className={cx('mm-branch', `mm-tone-${index % 8}`)} key={branch.id}>
            <MemoryNode
              node={branch}
              depth={1}
              expanded={expanded}
              toggle={toggle}
              usingAi={usingAi}
              expandingId={expandingId}
              onExpand={expand}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function formatTime(ts: number): string {
  const date = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
