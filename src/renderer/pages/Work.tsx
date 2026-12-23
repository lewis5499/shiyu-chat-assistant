import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  CircleDot,
  Clock3,
  Filter,
  ListChecks,
  Search,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../context';
import { Avatar, EmptyState, EvidenceChip, StatusPill, cx } from '../components';
import { SelectMenu } from '../controls';
import { formatDateTime } from '../../shared/periods';
import { STATUS_LABEL } from '../../shared/reportFormat';
import type { Task, TaskStatus } from '../../shared/types';

const COLUMNS: { status: TaskStatus; title: string; icon: typeof CircleDot }[] = [
  { status: 'blocked', title: '遇到阻碍', icon: CircleAlert },
  { status: 'doing', title: '进行中', icon: Clock3 },
  { status: 'todo', title: '待处理', icon: CircleDot },
  { status: 'done', title: '已完成', icon: CheckCircle2 },
];

export default function Work() {
  const { workspace, refresh, toast, openEvidence, navigate } = useApp();
  const [search, setSearch] = useState('');
  const [project, setProject] = useState('all');
  const [showAllDone, setShowAllDone] = useState(false);
  const [updating, setUpdating] = useState<string | null>(null);

  const projects = useMemo(
    () => [...new Set(workspace.tasks.map((t) => t.project).filter(Boolean))] as string[],
    [workspace.tasks],
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.tasks.filter((t) => {
      if (project !== 'all' && t.project !== project) return false;
      if (!q) return true;
      return `${t.title} ${t.detail} ${t.owner || ''} ${t.project || ''}`.toLowerCase().includes(q);
    });
  }, [workspace.tasks, search, project]);
  const byStatus = (status: TaskStatus) => filtered.filter((t) => t.status === status);
  const done = byStatus('done');
  const active = workspace.tasks.filter((t) => t.status !== 'done');
  const blocked = active.filter((t) => t.status === 'blocked');
  const dueToday = active.filter((t) => t.dueLabel?.includes('今天'));
  const completion = workspace.tasks.length ? Math.round((workspace.tasks.filter((t) => t.status === 'done').length / workspace.tasks.length) * 100) : 0;

  async function changeStatus(task: Task, status: TaskStatus) {
    if (status === task.status) return;
    setUpdating(task.id);
    try {
      await window.shiyu.updateTask({ id: task.id, status });
      await refresh();
      toast(`已更新为「${STATUS_LABEL[status]}」。`, 'success');
    } catch (error) {
      toast(`状态没有更新成功：${(error as Error).message}`, 'error');
    } finally {
      setUpdating(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>工作进展</h1>
        </div>
      </div>

      <div className="page-body">
        <section className="work-overview-strip card">
          <div className="work-overview-item">
            <span className="work-overview-icon blue"><ListChecks size={16} /></span>
            <div><span>全部事项</span><strong>{workspace.tasks.length}</strong></div>
          </div>
          <div className="work-overview-divider" />
          <div className="work-overview-item">
            <span className="work-overview-icon amber"><Clock3 size={16} /></span>
            <div><span>未完成</span><strong>{active.length}</strong></div>
          </div>
          <div className="work-overview-divider" />
          <div className="work-overview-item">
            <span className="work-overview-icon red"><CircleAlert size={16} /></span>
            <div><span>遇到阻碍</span><strong>{blocked.length}</strong></div>
          </div>
          <div className="work-overview-divider" />
          <div className="work-overview-item">
            <span className="work-overview-icon teal"><CheckCircle2 size={16} /></span>
            <div><span>完成率</span><strong>{completion}%</strong></div>
          </div>
        </section>

        {workspace.tasks.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<ListChecks size={24} />}
              title={workspace.messages.length > 0 ? '还没有待办事项' : '还没有聊天记录'}
              description={workspace.messages.length > 0 ? '生成周期总结后，聊天里提到的事情、负责人和截止时间会自动整理到这里。' : '从本机微信读取，或导入聊天记录后，就可以生成总结并把答应的事情整理成待办。'}
              action={<button className="btn primary" onClick={() => navigate(workspace.messages.length > 0 ? 'reports' : 'export')}><Sparkles size={15} /> {workspace.messages.length > 0 ? '去生成周期总结' : '去导入聊天记录'}</button>}
            />
          </div>
        ) : (
          <section className="kanban-board">
            {COLUMNS.map((col) => {
              const list = col.status === 'done' && !showAllDone ? done.slice(0, 2) : byStatus(col.status);
              const hidden = col.status === 'done' && !showAllDone ? Math.max(0, done.length - list.length) : 0;
              const Icon = col.icon;
              return (
                <div className={cx('kanban-col', `kanban-${col.status}`)} key={col.status}>
                  <div className="kanban-head">
                    <div className="kanban-title">
                      <span className={cx('kanban-icon', `marker-${col.status}`)}><Icon size={14} /></span>
                      <div><h3>{col.title}</h3></div>
                    </div>
                    <span className="kanban-count">{byStatus(col.status).length}</span>
                  </div>
                  <div className="kanban-list">
                    {list.map((task) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        updating={updating === task.id}
                        onStatus={(s) => changeStatus(task, s)}
                        onEvidence={openEvidence}
                        onChat={task.chatId ? () => navigate('chats', { chatId: task.chatId!, focusMessageId: task.sourceMessageIds[0] }) : undefined}
                      />
                    ))}
                    {hidden > 0 && (
                      <button className="show-more-btn" onClick={() => setShowAllDone(true)}>
                        再显示 {hidden} 项已完成
                      </button>
                    )}
                    {list.length === 0 && <div className="kanban-empty">还没有事项</div>}
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </>
  );
}

function TaskCard({
  task,
  updating,
  onStatus,
  onEvidence,
  onChat,
}: {
  task: Task;
  updating: boolean;
  onStatus: (status: TaskStatus) => void;
  onEvidence: (id: string) => void;
  onChat?: () => void;
}) {
  const { workspace, toast } = useApp();
  return (
    <article className={cx('task-card', `task-${task.status}`, updating && 'is-updating')} title={task.detail}>
      <div className="task-card-top">
        <span className="project-chip">{task.project || '日常协作'}</span>
        {task.priority === 'high' && task.status !== 'done' && <span className="priority-high">重要</span>}
      </div>
      <h4>{task.title}</h4>
      <div className="task-meta">
        {task.owner && (
          <span className="task-owner">
            {task.owner === workspace.selfName
              ? <Avatar name={task.owner} color="#3678ee" size="xs" />
              : <Avatar name={task.owner} color="#8d9bb0" size="xs" />}
            {task.owner}
          </span>
        )}
        {task.dueLabel && <span className={cx('task-due', task.status !== 'done' && task.dueLabel.includes('今天') && 'due-today')}><Clock3 size={11} />{task.dueLabel}</span>}
      </div>
      <div className="task-evidence-row">
        {task.chatId && (
          <button className="task-chat-link" onClick={onChat} disabled={!onChat}>
            {workspace.chats.find((c) => c.id === task.chatId)?.name || '查看聊天'}
          </button>
        )}
        {task.sourceMessageIds[0] && (
          <button className="evidence-inline" onClick={() => onEvidence(task.sourceMessageIds[0])}>
            原文
          </button>
        )}
      </div>
      <div className="task-card-foot">
        <SelectMenu
          variant="inline"
          className="task-status-menu"
          ariaLabel="调整状态"
          value={task.status}
          disabled={updating}
          options={COLUMNS.map((column) => ({ value: column.status, label: column.title }))}
          onChange={(value) => {
            const next = value as TaskStatus;
            if (next === 'done' && task.status !== 'done') toast('标记为已完成后，会保留在「已完成」一列。', 'info');
            onStatus(next);
          }}
        />
      </div>
    </article>
  );
}
