import { useState } from 'react';
import { ListChecks, Trash2 } from 'lucide-react';
import type { Message, Task, TaskInput } from '../../shared/types';
import { toDateKey, formatFullDateTime } from '../../shared/periods';
import { Modal } from '../components';
import { useApp } from '../context';

export default function TaskEditor({ task, message, close }: { task?: Task; message?: Message; close: () => void }) {
  const { workspace, toast, refresh } = useApp();
  const source = message ?? (task?.sourceMessageIds[0] ? workspace.messages.find(m => m.id === task.sourceMessageIds[0]) : undefined);
  const [form, setForm] = useState<TaskInput>({
    id: task?.id, updatedAt: task?.updatedAt, messageId: message?.id,
    title: task?.title || message?.text.trim().split(/\r?\n/)[0].slice(0, 80) || message?.mediaName || '',
    detail: task?.detail || '', status: task?.status || 'todo', priority: task?.priority || 'medium',
    owner: task?.owner ?? (task ? '' : workspace.selfName),
    project: task?.project ?? (message ? workspace.chats.find(c => c.id === message.chatId)?.name || '' : ''),
    date: task?.dueAt ? toDateKey(task.dueAt) : '',
  });
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (fields: Partial<TaskInput>) => setForm(prev => ({ ...prev, ...fields }));
  async function submit(remove = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (remove && task) await window.shiyu.removeTask({ id: task.id, updatedAt: task.updatedAt });
      else await window.shiyu.saveTask(form);
      await refresh();
      toast(remove ? '已删除待办，保留原消息。' : '待办已保存到工作进展。', 'success');
      close();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return <Modal open title={task ? '编辑待办' : '新建待办'} icon={<ListChecks size={18} />} width={580} onClose={() => { if (!busy) close(); }}
    footer={<>
      {task && !removing ? <button className="sy-delete" disabled={busy} onClick={() => setRemoving(true)}><Trash2 size={14}/>删除待办</button> : <span>{removing ? '确认删除这项待办？' : '只保存在本机'}</span>}
      <div className="modal-footer-actions">
        <button className="btn secondary" disabled={busy} onClick={() => removing ? setRemoving(false) : close()}>取消</button>
        {removing ? <button className="btn primary sy-confirm" disabled={busy} onClick={() => submit(true)}>确认删除</button> :
          <button className="btn primary" disabled={busy || !form.title.trim()} onClick={() => submit()}>保存待办</button>}
      </div>
    </>}>
    <div className="sy-editor">
      {source && <div className="sy-source"><b>{source.senderName} · {formatFullDateTime(source.timestamp)}</b><p>{source.text}</p></div>}
      <label className="sy-full">标题<input autoFocus maxLength={160} value={form.title} placeholder="需要跟进什么？" onChange={e => set({ title: e.target.value })}/></label>
      <label>项目<input maxLength={100} value={form.project} onChange={e => set({ project: e.target.value })}/></label>
      <label>负责人<input maxLength={80} value={form.owner} onChange={e => set({ owner: e.target.value })}/></label>
      <label>截止日期<input type="date" value={form.date} onChange={e => set({ date: e.target.value })}/></label>
      <label>优先级<select value={form.priority} onChange={e => set({ priority: e.target.value as Task['priority'] })}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label>
      <label className="sy-full">详情<textarea rows={3} maxLength={4000} value={form.detail} placeholder="补充背景、交付要求或下一步" onChange={e => set({ detail: e.target.value })}/></label>
      {error && <div className="sy-full inline-alert error">{error}</div>}
    </div>
  </Modal>;
}
