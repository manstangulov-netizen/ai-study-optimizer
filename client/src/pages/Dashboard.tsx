import { useState, type ReactNode } from 'react';
import {
  LuCircleAlert, LuCalendarClock, LuCircleCheck, LuHourglass, LuLightbulb, LuListTodo, LuPlus, LuSparkles, LuDatabase, LuClock, LuChartBar, LuTable, LuTimer } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidateTaskData, useQuery } from '../lib/api';
import { useRouter } from '../lib/app';
import { fmtDate, fmtDuration } from '../lib/format';
import type { Task } from '../lib/types';
import { BarChart, LineChart, ProgressRing, SplitBar } from '../components/charts';
import { Button, Card, ErrorBox, Segmented, Skeleton, SubjectTag, cx, errorText, useUi } from '../components/ui';
import { TaskItem } from '../components/TaskItem';
import { useTaskEditor } from '../components/TaskForm';

interface Dash {
  now: string;
  counts: { total: number; completed: number; pending: number; overdue: number; upcoming: number };
  todayTasks: Task[];
  week: { date: string; completed: number; studyMinutes: number }[];
  weekCompletion: number | null;
  subjects: { subject: string; total: number; completed: number; pending: number }[];
  trend: { weekStart: string; completed: number; sessions: number }[];
  recommendations: { key: string; params?: Record<string, any>; taskId?: number }[];
  sessionsCompleted: number; studyMinutesTotal: number; hasDemo: boolean;
}

export function Dashboard() {
  const { t, lang, tl } = useI18n();
  const { navigate } = useRouter();
  const editor = useTaskEditor();
  const { toast } = useUi();
  const { data, error, loading, reload } = useQuery<Dash>('/api/dashboard', ['dashboard']);
  const [demoBusy, setDemoBusy] = useState(false);
  const [allSubjects, setAllSubjects] = useState(false);
  const [view, setView] = useState<'chart' | 'table'>('chart');

  const loadDemo = async () => {
    setDemoBusy(true);
    try { await api('/api/demo', { method: 'POST', body: {} }); toast(t('dashboard.demoLoaded')); invalidateTaskData(); }
    catch (e) { toast(errorText(e, t), 'error'); }
    finally { setDemoBusy(false); }
  };

  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <DashSkeleton />;
  if (!data) return null;
  const c = data.counts;
  const weekday = tl<string[]>('weekdays.short');
  const recText = (r: Dash['recommendations'][0]) => {
    const p = { ...(r.params || {}) };
    if (p.subject) p.subject = t(`subjects.${p.subject}`);
    if (p.date) p.date = fmtDate(p.date, lang);
    return t(`dashboard.recs.${r.key}`, p);
  };
  const askAi = () => {
    const prompt = lang === 'ru'
      ? 'Посмотри на мои задачи и дай 3–5 конкретных советов: что сделать сегодня, что завтра, и как не перегрузиться.'
      : 'Look at my tasks and give me 3–5 concrete tips: what to do today, what tomorrow, and how not to get overloaded.';
    navigate(`/assistant?prompt=${encodeURIComponent(prompt)}&useTasks=1`);
  };

  const subjects = allSubjects ? data.subjects.filter((s) => s.subject !== 'other' || s.total > 0) : data.subjects.filter((s) => s.total > 0);

  return (
    <div className="page dashboard">
      {c.total === 0 && (
        <section className="hero-empty card">
          <div>
            <h1>{t('dashboard.emptyTitle')}</h1>
            <p className="muted">{t('dashboard.emptyText')}</p>
            <div className="row gap">
              <Button variant="primary" icon={<LuPlus />} onClick={() => editor.open()}>{t('dashboard.addTask')}</Button>
              <Button icon={<LuDatabase />} onClick={loadDemo} loading={demoBusy}>{t('dashboard.loadDemo')}</Button>
            </div>
          </div>
          <div className="hero-art" aria-hidden><LuSparkles /></div>
        </section>
      )}

      <div className="stats">
        <Stat icon={<LuListTodo />} tone="purple" label={t('dashboard.total')} value={c.total} />
        <Stat icon={<LuCircleCheck />} tone="success" label={t('dashboard.completed')} value={c.completed} />
        <Stat icon={<LuHourglass />} tone="blue" label={t('dashboard.pending')} value={c.pending} />
        <Stat icon={<LuCircleAlert />} tone="danger" label={t('dashboard.overdue')} value={c.overdue} />
        <Stat icon={<LuCalendarClock />} tone="warning" label={t('dashboard.upcoming')} value={c.upcoming} />
      </div>

      <div className="grid-main">
        <Card title={t('dashboard.todayTitle')} className="today-card"
          actions={<Button size="sm" variant="ghost" icon={<LuPlus />} onClick={() => editor.open()}>{t('dashboard.addTask')}</Button>}>
          {data.todayTasks.length === 0
            ? <p className="muted pad-y">{t('dashboard.todayEmpty')}</p>
            : <div className="task-list">{data.todayTasks.map((task) => (
              <div key={task.id} className="today-row">
                <TaskItem task={task} compact onOpen={() => navigate('/tasks?open=' + task.id)} />
                {task.plannedToday && !task.completed && <span className="planned-chip"><LuClock aria-hidden /> {t('dashboard.planned')}</span>}
              </div>
            ))}</div>}
        </Card>

        <div className="stack">
          <Card title={t('dashboard.quickTitle')}>
            <div className="quick">
              <button className="quick-btn" onClick={() => editor.open()}><LuPlus aria-hidden /><span>{t('dashboard.addTask')}</span></button>
              <button className="quick-btn" onClick={() => navigate('/planner?generate=1')}><LuCalendarClock aria-hidden /><span>{t('dashboard.generatePlan')}</span></button>
              <button className="quick-btn" onClick={() => navigate('/assistant')}><LuSparkles aria-hidden /><span>{t('dashboard.askAi')}</span></button>
              <button className="quick-btn" onClick={() => navigate('/focus')}><LuTimer aria-hidden /><span>{t('dashboard.startFocus')}</span></button>
            </div>
          </Card>
          <Card title={t('dashboard.recsTitle')} subtitle={t('dashboard.recsHint')}
            actions={c.total > 0 ? <Button size="sm" variant="ghost" icon={<LuSparkles />} onClick={askAi}>{t('dashboard.aiAdvice')}</Button> : undefined}>
            {data.recommendations.length === 0
              ? <p className="muted">{t('dashboard.subjectsEmpty')}</p>
              : <ul className="recs">{data.recommendations.map((r, i) => (
                <li key={i} className={cx('rec', `rec-${r.key}`)}>
                  <LuLightbulb aria-hidden />
                  <span>{recText(r)}</span>
                </li>
              ))}</ul>}
          </Card>
        </div>
      </div>

      <Card title={t('dashboard.weeklyTitle')} className="weekly"
        actions={<Segmented size="sm" ariaLabel="view" value={view} onChange={setView} options={[
          { value: 'chart', label: <><LuChartBar aria-hidden /> {t('dashboard.chartView')}</> },
          { value: 'table', label: <><LuTable aria-hidden /> {t('dashboard.tableView')}</> },
        ]} />}>
        <div className="weekly-grid">
          <div className="ring-box">
            {data.weekCompletion === null
              ? <><ProgressRing value={0} label={t('dashboard.weekCompletionNone')} /><p className="muted small center">{t('dashboard.weekCompletionNone')}</p></>
              : <><ProgressRing value={data.weekCompletion} /><p className="small center"><b>{t('dashboard.weekCompletion')}</b><br /><span className="muted">{t('dashboard.weekCompletionHint')}</span></p></>}
          </div>
          {view === 'chart' ? (
            <>
              <div>
                <h3 className="chart-title">{t('dashboard.tasksCompletedPerDay')}</h3>
                <BarChart ariaLabel={t('dashboard.tasksCompletedPerDay')}
                  data={data.week.map((d) => ({ label: weekday[new Date(d.date + 'T00:00:00Z').getUTCDay()], sub: fmtDate(d.date, lang, { weekday: 'long', day: 'numeric', month: 'short' }), value: d.completed }))} />
              </div>
              <div>
                <h3 className="chart-title">{t('dashboard.studyMinutesPerDay')}</h3>
                <BarChart ariaLabel={t('dashboard.studyMinutesPerDay')} format={(v) => (v ? fmtDuration(v, t) : '0')}
                  data={data.week.map((d) => ({ label: weekday[new Date(d.date + 'T00:00:00Z').getUTCDay()], sub: fmtDate(d.date, lang, { weekday: 'long', day: 'numeric', month: 'short' }), value: d.studyMinutes }))} />
              </div>
            </>
          ) : (
            <div className="span-2 table-wrap">
              <table className="table">
                <thead><tr><th>{t('dashboard.day')}</th><th>{t('dashboard.tasksCompletedPerDay')}</th><th>{t('dashboard.studyMinutesPerDay')}</th></tr></thead>
                <tbody>{data.week.map((d) => <tr key={d.date}><td>{fmtDate(d.date, lang, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>{d.completed}</td><td>{d.studyMinutes}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      <div className="grid-2">
        <Card title={t('dashboard.subjectsTitle')}
          actions={<Button size="sm" variant="ghost" onClick={() => setAllSubjects((v) => !v)}>{t(allSubjects ? 'dashboard.showActiveSubjects' : 'dashboard.showAllSubjects')}</Button>}>
          <div className="legend" aria-hidden>
            <span><i className="lg-done" />{t('dashboard.completedLegend')}</span>
            <span><i className="lg-rest" />{t('dashboard.pendingLegend')}</span>
          </div>
          {subjects.length === 0
            ? <p className="muted">{t('dashboard.subjectsEmpty')}</p>
            : <ul className="subjects">
              {subjects.map((s) => (
                <li key={s.subject} aria-label={`${t(`subjects.${s.subject}`)}: ${s.completed}/${s.total}`}>
                  <div className="subj-row">
                    <SubjectTag subject={s.subject} />
                    <span className="subj-nums"><b>{s.completed}</b><span className="muted">/{s.total}</span>{s.pending > 0 && <span className="muted small"> · {t('dashboard.pendingLegend').toLowerCase()} {s.pending}</span>}</span>
                  </div>
                  <SplitBar done={s.completed} total={s.total} />
                </li>
              ))}
            </ul>}
        </Card>

        <Card title={t('dashboard.progressTitle')}>
          <div className="mini-stats">
            <div><span className="muted small">{t('dashboard.sessionsCompleted')}</span><b>{data.sessionsCompleted}</b></div>
            <div><span className="muted small">{t('dashboard.studyTime')}</span><b>{fmtDuration(data.studyMinutesTotal, t)}</b></div>
          </div>
          <h3 className="chart-title">{t('dashboard.trendCompleted')}</h3>
          <LineChart ariaLabel={t('dashboard.trendCompleted')} data={data.trend.map((w) => ({ label: fmtDate(w.weekStart, lang), sub: t('dashboard.weeksAgo', { date: fmtDate(w.weekStart, lang) }), value: w.completed }))} />
          <h3 className="chart-title">{t('dashboard.trendSessions')}</h3>
          <LineChart ariaLabel={t('dashboard.trendSessions')} data={data.trend.map((w) => ({ label: fmtDate(w.weekStart, lang), sub: t('dashboard.weeksAgo', { date: fmtDate(w.weekStart, lang) }), value: w.sessions }))} />
        </Card>
      </div>
    </div>
  );
}

function Stat({ icon, label, value, tone }: { icon: ReactNode; label: string; value: number; tone: string }) {
  return (
    <div className={cx('stat', `stat-${tone}`)}>
      <span className="stat-ic" aria-hidden>{icon}</span>
      <div><b className="stat-value">{value}</b><span className="stat-label">{label}</span></div>
    </div>
  );
}

function DashSkeleton() {
  return (
    <div className="page">
      <div className="stats">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="stat"><Skeleton h={40} w={40} r={12} /><div style={{ flex: 1 }}><Skeleton h={22} w="40%" /><Skeleton h={12} w="70%" className="mt8" /></div></div>)}</div>
      <div className="grid-main">
        <div className="card">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={56} className="mt8" />)}</div>
        <div className="card"><Skeleton h={120} /></div>
      </div>
      <div className="card"><Skeleton h={180} /></div>
    </div>
  );
}

