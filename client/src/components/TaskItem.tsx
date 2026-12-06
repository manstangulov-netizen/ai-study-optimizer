import { useState } from 'react';
import { LuCheck, LuClock, LuCalendar, LuPencil, LuTrash2, LuRotateCcw, LuTimer, LuListChecks } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidateTaskData } from '../lib/api';
import { fmtDeadline, fmtDuration, nowLocalStr } from '../lib/format';
import type { Task } from '../lib/types';
import { Badge, IconButton, PriorityBadge, SubjectTag, cx, errorText, useUi } from './ui';
import { useTaskEditor } from './TaskForm';
import { useRouter } from '../lib/app';

export function useTaskActions() {
  const { t } = useI18n();
  const { toast, confirm } = useUi();
  const toggle = async (task: Task) => {
    try {
      await api(`/api/tasks/${task.id}/complete`, { method: 'POST', body: { completed: !task.completed } });
      toast(t(task.completed ? 'tasks.reopened' : 'tasks.markedDone'));
      invalidateTaskData();
    } catch (e) { toast(errorText(e, t), 'error'); }
  };
  const remove = async (task: Task) => {
    const ok = await confirm({ title: t('tasks.deleteConfirmTitle'), text: t('tasks.deleteConfirmText', { title: task.title }), confirmLabel: t('common.delete'), danger: true });
    if (!ok) return false;
    try {
      await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
      toast(t('tasks.deleted'));
      invalidateTaskData();
      return true;
    } catch (e) { toast(errorText(e, t), 'error'); return false; }
  };
  return { toggle, remove };
}

export function CheckButton({ done, onClick, label }: { done: boolean; onClick: () => Promise<void> | void; label: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className={cx('check', done && 'checked')} aria-pressed={done} aria-label={label} title={label} disabled={busy}
      onClick={async (e) => { e.stopPropagation(); setBusy(true); try { await onClick(); } finally { setBusy(false); } }}>
      {done && <LuCheck aria-hidden />}
    </button>
  );
}

export function TaskItem({ task, onOpen, compact }: { task: Task; onOpen?: (t: Task) => void; compact?: boolean }) {
  const { t, lang } = useI18n();
  const { toggle, remove } = useTaskActions();
  const editor = useTaskEditor();
  const { navigate } = useRouter();
  const overdue = !task.completed && task.deadline <= nowLocalStr();
  return (
    <div className={cx('task-item', task.completed && 'done', overdue && 'overdue', compact && 'compact')}
      onClick={() => onOpen?.(task)} role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined}
      onKeyDown={(e) => { if (onOpen && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen(task); } }}>
      <CheckButton done={task.completed} onClick={() => toggle(task)} label={t(task.completed ? 'tasks.reopen' : 'tasks.complete')} />
      <div className="task-main">
        <div className="task-title-row">
          <span className="task-title">{task.title}</span>
          {task.isDemo && <Badge tone="blue">{t('common.demo')}</Badge>}
        </div>
        <div className="task-meta">
          <SubjectTag subject={task.subject} compact />
          <span className={cx('meta', overdue && 'text-danger')}><LuCalendar aria-hidden /> {fmtDeadline(task.deadline, lang, t)}</span>
          <span className="meta"><LuClock aria-hidden /> {fmtDuration(task.durationMinutes, t)}</span>
          {task.steps && task.steps.total > 0 && <span className={cx('meta', task.steps.done === task.steps.total && 'text-success')} title={t('steps.title')}><LuListChecks aria-hidden /> {task.steps.done}/{task.steps.total}</span>}
          {!compact && <span className="meta">{t(`taskType.${task.taskType}`)}</span>}
          {!compact && <span className="meta">{t(`difficulty.${task.difficulty}`)}</span>}
        </div>
      </div>
      <div className="task-side">
        {overdue ? <Badge tone="danger">{t('tasks.overdueBadge')}</Badge> : task.completed ? <Badge tone="success">{t('tasks.statusDone')}</Badge> : <PriorityBadge p={task.priority} />}
        {!compact && (
          <div className="task-actions" onClick={(e) => e.stopPropagation()}>
            {!task.completed && <IconButton label={t('focus.startForTask')} onClick={() => navigate(`/focus?task=${task.id}`)}><LuTimer /></IconButton>}
            <IconButton label={t('common.edit')} onClick={() => editor.open(task)}><LuPencil /></IconButton>
            {task.completed && <IconButton label={t('tasks.reopen')} onClick={() => toggle(task)}><LuRotateCcw /></IconButton>}
            <IconButton label={t('common.delete')} onClick={() => remove(task)} className="danger-hover"><LuTrash2 /></IconButton>
          </div>
        )}
      </div>
    </div>
  );
}
