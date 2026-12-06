import { useEffect, useState, type ReactNode } from 'react';
import { LuPlay, LuPause, LuRotateCcw, LuSquare, LuTimer, LuFlame, LuCalendarDays, LuCoffee, LuTarget, LuSkipForward } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidate, useQuery } from '../lib/api';
import { useRouter } from '../lib/app';
import { askNotifyPermission, claimPeriod, fmtClock, focusStore, useFocus } from '../lib/focus';
import { fmtDate } from '../lib/format';
import type { Task } from '../lib/types';
import { BarChart } from '../components/charts';
import { Button, Card, Field, PageHeader, Segmented, Select, SubjectTag, cx, errorText, useUi } from '../components/ui';

export interface FocusStats {
  todayMinutes: number; todaySessions: number; weekMinutes: number; streak: number;
  week: { date: string; minutes: number }[];
  recent: { id: number; taskId: number | null; subject: string | null; title: string | null; minutes: number; endedAt: string }[];
}

const WORK = ['15', '25', '45', '60'] as const;
const BREAK = ['5', '10', '15'] as const;

export function FocusPage() {
  const { t, tl, lang } = useI18n();
  const { toast } = useUi();
  const weekday = tl<string[]>('weekdays.short');
  const { search } = useRouter();
  const st = useFocus();
  const tasks = useQuery<{ tasks: Task[] }>('/api/tasks', ['tasks']);
  const stats = useQuery<FocusStats>('/api/focus', ['focus']);
  const [, tick] = useState(0);
  const running = st.endsAt !== null;
  const left = focusStore.remaining();
  const total = (st.mode === 'work' ? st.workMin : st.breakMin) * 60;
  const started = running || st.startedAt !== null;

  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);

  // /focus?task=12 picks the task (only when the timer is idle)
  useEffect(() => {
    const id = Number(search.get('task'));
    if (id && !started) focusStore.setTask(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pending = (tasks.data?.tasks || []).filter((x) => !x.completed);
  const task = pending.find((x) => x.id === st.taskId) || null;

  const finishEarly = async () => {
    const minutes = focusStore.elapsedWorkMin();
    const { periodId, taskId } = focusStore.get();
    focusStore.switchTo('work');
    if (minutes < 1) { toast(t('focus.tooShort'), 'info'); return; }
    if (!claimPeriod(periodId)) return;
    try {
      await api('/api/focus', { method: 'POST', body: { taskId, minutes } });
      invalidate('focus');
      toast(t('focus.saved', { min: minutes }));
    } catch (e) { toast(errorText(e, t), 'error'); }
  };

  const pct = total ? 1 - left / total : 0;
  const R = 108, C = 2 * Math.PI * R;
  const s = stats.data;

  return (
    <div className="page">
      <PageHeader title={t('focus.title')} subtitle={t('focus.subtitle')} />

      <div className="focus-grid">
        <Card className={cx('focus-card', st.mode === 'break' && 'is-break')}>
          <div className="focus-mode">
            <Segmented size="sm" ariaLabel={t('focus.mode')} value={st.mode}
              onChange={(m) => { if (!running) focusStore.switchTo(m); }}
              options={[{ value: 'work', label: <><LuTarget aria-hidden /> {t('focus.work')}</> }, { value: 'break', label: <><LuCoffee aria-hidden /> {t('focus.break')}</> }]} />
          </div>

          <div className="focus-ring" role="timer" aria-live="off" aria-label={fmtClock(left)}>
            <svg viewBox="0 0 240 240" aria-hidden>
              <circle cx="120" cy="120" r={R} className="ring-track" />
              <circle cx="120" cy="120" r={R} className="ring-fill" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} transform="rotate(-90 120 120)" />
            </svg>
            <div className="focus-time">
              <b>{fmtClock(left)}</b>
              <span className="muted small">{st.mode === 'work' ? (task ? task.title : t('focus.noTask')) : t('focus.breakHint')}</span>
            </div>
          </div>

          <div className="focus-actions">
            {!running
              ? <Button variant="primary" size="lg" icon={<LuPlay />} onClick={() => { askNotifyPermission(); focusStore.start(); }}>{started ? t('focus.resume') : t('focus.start')}</Button>
              : <Button variant="primary" size="lg" icon={<LuPause />} onClick={() => focusStore.pause()}>{t('focus.pause')}</Button>}
            {st.mode === 'work' && started && <Button size="lg" icon={<LuSquare />} onClick={finishEarly}>{t('focus.finish')}</Button>}
            {st.mode === 'break' && <Button size="lg" icon={<LuSkipForward />} onClick={() => focusStore.switchTo('work')}>{t('focus.skipBreak')}</Button>}
            {started && <Button variant="ghost" size="lg" icon={<LuRotateCcw />} onClick={() => focusStore.reset()}>{t('common.reset')}</Button>}
          </div>

          <div className="focus-settings">
            <Field label={t('focus.task')} htmlFor="focus-task">
              <Select id="focus-task" value={st.taskId ?? ''} disabled={started} onChange={(e) => focusStore.setTask(e.target.value ? Number(e.target.value) : null)}>
                <option value="">{t('focus.noTask')}</option>
                {pending.map((x) => <option key={x.id} value={x.id}>{t(`subjects.${x.subject}`)} — {x.title}</option>)}
              </Select>
            </Field>
            <div className="focus-durations">
              <div>
                <span className="focus-label">{t('focus.workLen')}</span>
                <Segmented size="sm" ariaLabel={t('focus.workLen')} value={String(st.workMin) as any}
                  onChange={(v) => { if (!started) focusStore.setDurations(Number(v), st.breakMin); }}
                  options={WORK.map((v) => ({ value: v, label: `${v}` }))} />
              </div>
              <div>
                <span className="focus-label">{t('focus.breakLen')}</span>
                <Segmented size="sm" ariaLabel={t('focus.breakLen')} value={String(st.breakMin) as any}
                  onChange={(v) => { if (!started) focusStore.setDurations(st.workMin, Number(v)); }}
                  options={BREAK.map((v) => ({ value: v, label: `${v}` }))} />
              </div>
            </div>
            {started && <p className="muted small">{t('focus.lockedHint')}</p>}
          </div>
        </Card>

        <div className="stack">
          <div className="stats focus-stats">
            <FStat icon={<LuTimer />} tone="purple" value={s ? s.todayMinutes : '—'} label={t('focus.todayMin')} />
            <FStat icon={<LuTarget />} tone="blue" value={s ? s.todaySessions : '—'} label={t('focus.todaySessions')} />
            <FStat icon={<LuCalendarDays />} tone="success" value={s ? s.weekMinutes : '—'} label={t('focus.weekMin')} />
            <FStat icon={<LuFlame />} tone="warning" value={s ? s.streak : '—'} label={t('focus.streak')} />
          </div>

          <Card title={t('focus.chartTitle')}>
            {s && <BarChart ariaLabel={t('focus.chartTitle')} format={(v) => `${v}`}
              data={s.week.map((w) => ({ label: weekday[new Date(w.date + 'T00:00:00Z').getUTCDay()], sub: fmtDate(w.date, lang), value: w.minutes }))} />}
          </Card>

          <Card title={t('focus.recent')}>
            {s && s.recent.length === 0 && <p className="muted">{t('focus.noRecent')}</p>}
            <ul className="focus-recent">
              {s?.recent.map((r) => (
                <li key={r.id}>
                  {r.subject ? <SubjectTag subject={r.subject} compact /> : <span className="muted small">{t('focus.noTask')}</span>}
                  <span className="fr-title">{r.title || ''}</span>
                  <b>{r.minutes} {t('common.minutes')}</b>
                  <span className="muted small">{fmtDate(r.endedAt.slice(0, 10), lang)} {r.endedAt.slice(11, 16)}</span>
                </li>
              ))}
            </ul>
          </Card>

          <div className="banner banner-info"><LuTarget aria-hidden /><span>{t('focus.tip')}</span></div>
        </div>
      </div>
    </div>
  );
}

function FStat({ icon, label, value, tone }: { icon: ReactNode; label: string; value: number | string; tone: string }) {
  return (
    <div className={cx('stat', `stat-${tone}`)}>
      <span className="stat-ic" aria-hidden>{icon}</span>
      <div><b className="stat-value">{value}</b><span className="stat-label">{label}</span></div>
    </div>
  );
}
