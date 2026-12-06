import { useEffect, useMemo, useState } from 'react';
import { LuListTodo, LuPlus, LuSearch, LuSearchX, LuPencil, LuTrash2, LuX } from 'react-icons/lu';
import { useI18n } from '../i18n';
import ru from '../i18n/ru';
import en from '../i18n/en';
import { useQuery } from '../lib/api';
import { useRouter } from '../lib/app';
import { fmtDate, fmtDeadline, fmtDuration, nowLocalStr, todayStr } from '../lib/format';
import { ALL_SUBJECTS, DIFFICULTIES, PRIORITIES, TASK_TYPES, type Task } from '../lib/types';
import { TaskSteps } from '../components/TaskSteps';
import { Badge, Button, EmptyState, ErrorBox, Input, Modal, PageHeader, PriorityBadge, Select, Skeleton, SubjectTag, cx } from '../components/ui';
import { TaskItem, useTaskActions } from '../components/TaskItem';
import { useTaskEditor } from '../components/TaskForm';

type Tab = 'all' | 'today' | 'upcoming' | 'overdue' | 'completed';
type Sort = 'deadline' | 'priority' | 'created' | 'difficulty' | 'duration';
const RANK: Record<string, number> = { low: 0, medium: 1, high: 2, easy: 0, hard: 2 };

export function TasksPage() {
  const { t } = useI18n();
  const { search: qs, navigate } = useRouter();
  const editor = useTaskEditor();
  const { data, error, loading, reload } = useQuery<{ tasks: Task[] }>('/api/tasks', ['tasks']);
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [subject, setSubject] = useState('');
  const [priority, setPriority] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [type, setType] = useState('');
  const [sort, setSort] = useState<Sort>('deadline');
  const openId = Number(qs.get('open')) || null;

  useEffect(() => { if (qs.get('new') === '1') { editor.open(); navigate('/tasks', true); } }, [qs, editor, navigate]);

  const tasks = data?.tasks || [];
  const now = nowLocalStr();
  const today = todayStr();
  const counts = useMemo(() => ({
    all: tasks.length,
    today: tasks.filter((x) => !x.completed && x.deadline.slice(0, 10) === today).length,
    upcoming: tasks.filter((x) => !x.completed && x.deadline > now).length,
    overdue: tasks.filter((x) => !x.completed && x.deadline <= now).length,
    completed: tasks.filter((x) => x.completed).length,
  }), [tasks, now, today]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = tasks.filter((x) => {
      if (tab === 'today' && (x.completed || x.deadline.slice(0, 10) !== today)) return false;
      if (tab === 'upcoming' && (x.completed || x.deadline <= now)) return false;
      if (tab === 'overdue' && (x.completed || x.deadline > now)) return false;
      if (tab === 'completed' && !x.completed) return false;
      if (subject && x.subject !== subject) return false;
      if (priority && x.priority !== priority) return false;
      if (difficulty && x.difficulty !== difficulty) return false;
      if (type && x.taskType !== type) return false;
      if (needle && !x.title.toLowerCase().includes(needle) && !x.description.toLowerCase().includes(needle)
        && !(ru.subjects as any)[x.subject].toLowerCase().includes(needle) && !(en.subjects as any)[x.subject].toLowerCase().includes(needle)) return false;
      return true;
    });
    const cmp: Record<Sort, (a: Task, b: Task) => number> = {
      deadline: (a, b) => a.deadline.localeCompare(b.deadline),
      priority: (a, b) => RANK[b.priority] - RANK[a.priority] || a.deadline.localeCompare(b.deadline),
      created: (a, b) => b.createdAt.localeCompare(a.createdAt),
      difficulty: (a, b) => RANK[b.difficulty] - RANK[a.difficulty] || a.deadline.localeCompare(b.deadline),
      duration: (a, b) => b.durationMinutes - a.durationMinutes,
    };
    list = [...list].sort(cmp[sort]);
    if (tab === 'all') list.sort((a, b) => Number(a.completed) - Number(b.completed));
    return list;
  }, [tasks, tab, q, subject, priority, difficulty, type, sort, now, today, t]);

  const anyFilter = q || subject || priority || difficulty || type;
  const clear = () => { setQ(''); setSubject(''); setPriority(''); setDifficulty(''); setType(''); };
  const openTask = tasks.find((x) => x.id === openId);

  return (
    <div className="page">
      <PageHeader title={t('tasks.title')} subtitle={t('tasks.subtitle')}
        actions={<Button variant="primary" icon={<LuPlus />} onClick={() => editor.open()}>{t('tasks.add')}</Button>} />

      <div className="tabs" role="tablist" aria-label={t('tasks.title')}>
        {(['all', 'today', 'upcoming', 'overdue', 'completed'] as Tab[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} className={cx('tab', tab === k && 'active')} onClick={() => setTab(k)}>
            {t(`tasks.filters.${k}`)} <span className={cx('tab-count', k === 'overdue' && counts.overdue > 0 && 'danger')}>{counts[k]}</span>
          </button>
        ))}
      </div>

      <div className="filters card">
        <label className="search">
          <LuSearch aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('tasks.searchPlaceholder')} aria-label={t('common.search')} />
          {q && <button className="search-x" onClick={() => setQ('')} aria-label={t('common.reset')}><LuX /></button>}
        </label>
        <Select value={subject} onChange={(e) => setSubject(e.target.value)} aria-label={t('tasks.subject')}>
          <option value="">{t('tasks.anySubject')}</option>
          {ALL_SUBJECTS.map((s) => <option key={s} value={s}>{t(`subjects.${s}`)}</option>)}
        </Select>
        <Select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label={t('tasks.priority')}>
          <option value="">{t('tasks.anyPriority')}</option>
          {PRIORITIES.map((s) => <option key={s} value={s}>{t(`priority.${s}`)}</option>)}
        </Select>
        <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value)} aria-label={t('tasks.difficulty')}>
          <option value="">{t('tasks.anyDifficulty')}</option>
          {DIFFICULTIES.map((s) => <option key={s} value={s}>{t(`difficulty.${s}`)}</option>)}
        </Select>
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label={t('tasks.type')}>
          <option value="">{t('tasks.anyType')}</option>
          {TASK_TYPES.map((s) => <option key={s} value={s}>{t(`taskType.${s}`)}</option>)}
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t('tasks.sort')}>
          <option value="deadline">{t('tasks.sortDeadline')}</option>
          <option value="priority">{t('tasks.sortPriority')}</option>
          <option value="created">{t('tasks.sortCreated')}</option>
          <option value="difficulty">{t('tasks.sortDifficulty')}</option>
          <option value="duration">{t('tasks.sortDuration')}</option>
        </Select>
        {anyFilter && <Button variant="ghost" size="sm" onClick={clear}>{t('tasks.clearFilters')}</Button>}
      </div>

      {error && !data && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data && <div className="task-list">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={68} r={14} />)}</div>}
      {data && (tasks.length === 0
        ? <EmptyState icon={<LuListTodo />} title={t('tasks.empty')} text={t('tasks.emptyText')}
          action={<Button variant="primary" icon={<LuPlus />} onClick={() => editor.open()}>{t('tasks.add')}</Button>} />
        : filtered.length === 0
          ? <EmptyState icon={<LuSearchX />} title={t('tasks.noResults')} text={t('tasks.noResultsText')}
            action={anyFilter ? <Button onClick={clear}>{t('tasks.clearFilters')}</Button> : undefined} />
          : <>
            <p className="muted small">{t('tasks.count', { n: filtered.length })}</p>
            <div className="task-list">{filtered.map((task) => <TaskItem key={task.id} task={task} onOpen={(x) => navigate('/tasks?open=' + x.id)} />)}</div>
          </>)}

      {openTask && <TaskDetails task={openTask} onClose={() => navigate('/tasks', true)} />}
    </div>
  );
}

function TaskDetails({ task, onClose }: { task: Task; onClose: () => void }) {
  const { t, lang } = useI18n();
  const editor = useTaskEditor();
  const { toggle, remove } = useTaskActions();
  const overdue = !task.completed && task.deadline <= nowLocalStr();
  return (
    <Modal open onClose={onClose} title={task.title} size="md"
      footer={<>
        <Button variant="ghost" icon={<LuTrash2 />} className="danger-text" onClick={async () => { if (await remove(task)) onClose(); }}>{t('common.delete')}</Button>
        <Button icon={<LuPencil />} onClick={() => { onClose(); editor.open(task); }}>{t('common.edit')}</Button>
        <Button variant="primary" onClick={() => toggle(task)}>{t(task.completed ? 'tasks.reopen' : 'tasks.complete')}</Button>
      </>}>
      <div className="details">
        <div className="row gap wrap">
          <SubjectTag subject={task.subject} />
          {task.isDemo && <Badge tone="blue">{t('common.demo')}</Badge>}
          {overdue ? <Badge tone="danger">{t('tasks.overdueBadge')}</Badge> : task.completed && <Badge tone="success">{t('tasks.statusDone')}</Badge>}
        </div>
        <dl className="dl">
          <dt>{t('tasks.fieldDeadline')}</dt><dd className={cx(overdue && 'text-danger')}>{fmtDeadline(task.deadline, lang, t)}</dd>
          <dt>{t('tasks.duration')}</dt><dd>{fmtDuration(task.durationMinutes, t)}</dd>
          <dt>{t('tasks.fieldType')}</dt><dd>{t(`taskType.${task.taskType}`)}</dd>
          <dt>{t('tasks.fieldDifficulty')}</dt><dd>{t(`difficulty.${task.difficulty}`)}</dd>
          <dt>{t('tasks.fieldPriority')}</dt><dd><PriorityBadge p={task.priority} /></dd>
          <dt>{t('tasks.status')}</dt><dd>{t(task.completed ? 'tasks.statusDone' : 'tasks.statusPending')}{task.completedAt && ` · ${fmtDeadline(task.completedAt, lang, t)}`}</dd>
          <dt>{t('tasks.createdOn', { date: '' }).trim()}</dt><dd>{fmtDate(task.createdAt, lang, { day: 'numeric', month: 'long', year: 'numeric' })}</dd>
        </dl>
        <h3 className="h-sm">{t('tasks.description')}</h3>
        <p className={cx('pre-wrap', !task.description && 'muted')}>{task.description || t('tasks.noDescription')}</p>
        <TaskSteps task={task} />
      </div>
    </Modal>
  );
}
