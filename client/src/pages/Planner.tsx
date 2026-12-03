import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LuCalendarClock, LuCalendarDays, LuChevronLeft, LuChevronRight, LuCoffee, LuRefreshCw, LuSlidersHorizontal, LuTrash2, LuTriangleAlert, LuWandSparkles, LuCheck, LuPencil, LuCircleCheck,
} from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidate, invalidateTaskData, useQuery } from '../lib/api';
import { useRouter } from '../lib/app';
import { addDays, fmtDate, fmtDeadline, fmtDuration, mondayOf, nowLocalStr, toMin, todayStr } from '../lib/format';
import type { PlanSession, Task } from '../lib/types';
import { SUBJECT_COLORS } from '../lib/types';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, Modal, PageHeader, Segmented, Skeleton, SubjectTag, cx, errorText, fieldErrors, useUi } from '../components/ui';
import { KIND_ICON, WeekSchedule } from '../components/WeekSchedule';

interface Busy { date: string; start: string; end: string; name: string; kind: string }
interface PlanResp { sessions: PlanSession[]; busy: Busy[]; generatedAt: string | null; outdated: boolean; today: string; scheduleSet: boolean }
interface GenResult { created: number; warnings: any[]; suggestions: any[] }
const RESULT_KEY = 'aso.lastPlanResult';

export function PlannerPage() {
  const { t, lang, tl } = useI18n();
  const { search, navigate } = useRouter();
  const { toast, confirm } = useUi();
  const [view, setView] = useState<'week' | 'day'>(() => (window.innerWidth < 760 ? 'day' : 'week'));
  const [weekStart, setWeekStart] = useState(() => mondayOf(todayStr()));
  const [day, setDay] = useState(todayStr());
  const from = view === 'week' ? weekStart : day;
  const to = view === 'week' ? addDays(weekStart, 6) : day;
  const plan = useQuery<PlanResp>(`/api/plan?from=${from}&to=${to}`, ['plan']);
  const upcoming = useQuery<PlanResp>(`/api/plan?from=${todayStr()}&to=${addDays(todayStr(), 60)}`, ['plan']);
  const tasks = useQuery<{ tasks: Task[] }>('/api/tasks', ['tasks']);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GenResult | null>(() => { try { return JSON.parse(sessionStorage.getItem(RESULT_KEY) || 'null'); } catch { return null; } });
  const [availOpen, setAvailOpen] = useState(false);
  const [edit, setEdit] = useState<PlanSession | null>(null);
  const autoRan = useRef(false);

  const pendingTasks = (tasks.data?.tasks || []).filter((x) => !x.completed);
  const hasPlan = (upcoming.data?.sessions || []).some((s) => s.kind === 'study');

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api<GenResult>('/api/plan/generate', { method: 'POST', body: {} });
      setResult(r);
      try { sessionStorage.setItem(RESULT_KEY, JSON.stringify(r)); } catch { /* ignore */ }
      toast(r.created ? t('planner.generated', { n: r.created }) : t('planner.generatedNone'), r.created ? 'success' : 'info');
      invalidate('plan', 'dashboard');
    } catch (e) { toast(errorText(e, t), 'error'); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (search.get('generate') === '1' && !autoRan.current) {
      autoRan.current = true;
      navigate('/planner', true);
      generate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const clear = async () => {
    const ok = await confirm({ title: t('planner.clearConfirmTitle'), text: t('planner.clearConfirmText'), danger: true, confirmLabel: t('planner.clear') });
    if (!ok) return;
    try {
      await api('/api/plan', { method: 'DELETE' });
      setResult(null); sessionStorage.removeItem(RESULT_KEY);
      toast(t('planner.cleared')); invalidate('plan', 'dashboard');
    } catch (e) { toast(errorText(e, t), 'error'); }
  };

  const sessions = plan.data?.sessions || [];
  // study sessions + activities (sections, clubs…) merged per day, sorted by time
  const byDate = useMemo(() => {
    const m = new Map<string, Item[]>();
    const push = (date: string, it: Item) => { if (!m.has(date)) m.set(date, []); m.get(date)!.push(it); };
    for (const s of sessions) push(s.date, { type: 's', s });
    for (const b of plan.data?.busy || []) push(b.date, { type: 'b', b });
    for (const list of m.values()) list.sort((x, y) => (x.type === 's' ? x.s.start : x.b.start).localeCompare(y.type === 's' ? y.s.start : y.b.start));
    return m;
  }, [sessions, plan.data]);
  const studyMin = sessions.filter((s) => s.kind === 'study').reduce((a, s) => a + toMin(s.end) - toMin(s.start), 0);
  const studyCount = sessions.filter((s) => s.kind === 'study').length;
  const short = tl<string[]>('weekdays.short');

  const fmtW = (w: any) => t(`planner.warnings.${w.key}`, {
    title: w.title || '', subject: w.subject ? t(`subjects.${w.subject}`) : '', minutes: w.missingMinutes || 0,
    deadline: w.deadline ? fmtDeadline(w.deadline, lang, t) : '',
  });

  return (
    <div className="page planner">
      <PageHeader title={t('planner.title')} subtitle={t('planner.subtitle')} actions={<>
        <Button icon={<LuCalendarDays />} onClick={() => setAvailOpen(true)}>{t('week.title')}</Button>
        {hasPlan && <Button variant="ghost" icon={<LuTrash2 />} onClick={clear}>{t('planner.clear')}</Button>}
        <Button variant="primary" icon={hasPlan ? <LuRefreshCw /> : <LuWandSparkles />} loading={busy} onClick={generate} disabled={!pendingTasks.length && !hasPlan}>
          {busy ? t('planner.generating') : t(hasPlan ? 'planner.regenerate' : 'planner.generate')}
        </Button>
      </>} />

      {plan.data && !plan.data.scheduleSet && (
        <div className="onboard card">
          <div className="onboard-ic" aria-hidden><LuCalendarDays /></div>
          <div className="onboard-text">
            <h2>{t('week.onboardTitle')}</h2>
            <p className="muted">{t('week.onboardText')}</p>
          </div>
          <Button variant="primary" onClick={() => setAvailOpen(true)}>{t('week.onboardAction')}</Button>
        </div>
      )}

      {plan.data?.outdated && (
        <div className="banner banner-warning" role="status">
          <LuRefreshCw aria-hidden />
          <span>{t('planner.outdated')}</span>
          <Button size="sm" variant="primary" onClick={generate} loading={busy}>{t('planner.outdatedAction')}</Button>
        </div>
      )}

      {result && (result.warnings.length > 0) && (
        <Card className="warn-card" title={<><LuTriangleAlert aria-hidden className="text-warning" /> {t('planner.warningsTitle')}</>}
          actions={<Button size="sm" variant="ghost" onClick={() => { setResult(null); sessionStorage.removeItem(RESULT_KEY); }}>{t('common.close')}</Button>}>
          <ul className="warn-list">{result.warnings.map((w, i) => <li key={i}>{fmtW(w)}</li>)}</ul>
          {result.suggestions.length > 0 && <>
            <h3 className="h-sm">{t('planner.suggestionsTitle')}</h3>
            <ul className="sugg-list">{result.suggestions.map((s, i) => <li key={i}>{t(`planner.suggestions.${s.key}`, s.params)}</li>)}</ul>
            <Button size="sm" icon={<LuSlidersHorizontal />} onClick={() => setAvailOpen(true)}>{t('week.title')}</Button>
          </>}
        </Card>
      )}

      {!upcoming.loading && !hasPlan && !sessions.length && (
        <EmptyState icon={<LuCalendarClock />} title={t('planner.emptyTitle')} text={pendingTasks.length ? t('planner.emptyText') : t('planner.emptyNoTasks')}
          action={pendingTasks.length
            ? <Button variant="primary" icon={<LuWandSparkles />} onClick={generate} loading={busy}>{t('planner.generate')}</Button>
            : <Button variant="primary" onClick={() => navigate('/tasks?new=1')}>{t('dashboard.addTask')}</Button>} />
      )}

      {(hasPlan || sessions.length > 0) && (
        <Card>
          <div className="plan-toolbar">
            <Segmented ariaLabel="view" value={view} onChange={setView} options={[{ value: 'day', label: t('planner.daily') }, { value: 'week', label: t('planner.weekly') }]} />
            <div className="row gap-sm">
              <button className="icon-btn" aria-label={t('planner.prevWeek')} onClick={() => (view === 'week' ? setWeekStart(addDays(weekStart, -7)) : setDay(addDays(day, -1)))}><LuChevronLeft /></button>
              <button className="btn btn-ghost btn-sm" onClick={() => { setWeekStart(mondayOf(todayStr())); setDay(todayStr()); }}>{view === 'week' ? t('planner.thisWeek') : t('common.today')}</button>
              <button className="icon-btn" aria-label={t('planner.nextWeek')} onClick={() => (view === 'week' ? setWeekStart(addDays(weekStart, 7)) : setDay(addDays(day, 1)))}><LuChevronRight /></button>
              <b className="range-label">{view === 'week'
                ? `${fmtDate(weekStart, lang)} – ${fmtDate(addDays(weekStart, 6), lang)}`
                : fmtDate(day, lang, { weekday: 'long', day: 'numeric', month: 'long' })}</b>
            </div>
            <span className="muted small">{t('planner.totals', { study: fmtDuration(studyMin, t), sessions: studyCount })}</span>
          </div>

          {plan.error && <ErrorBox error={plan.error} onRetry={plan.reload} />}
          {plan.loading && !plan.data && <Skeleton h={300} />}

          {view === 'week' && plan.data && (
            <div className="week-grid">
              {Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).map((d) => {
                const list = byDate.get(d) || [];
                const isToday = d === todayStr();
                return (
                  <div key={d} className={cx('week-col', isToday && 'today')}>
                    <button className="week-head" onClick={() => { setDay(d); setView('day'); }}>
                      <span>{short[new Date(d + 'T00:00:00Z').getUTCDay()]}</span><b>{Number(d.slice(8))}</b>
                    </button>
                    <div className="week-body">
                      {list.length === 0 && <span className="muted small center pad-y">—</span>}
                      {list.map((it, i) => (it.type === 's' ? <SessionBlock key={it.s.id} s={it.s} compact onClick={() => setEdit(it.s)} /> : <BusyBlock key={'b' + i} b={it.b} compact />))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {view === 'day' && plan.data && (
            <div className="day-view">
              {(byDate.get(day) || []).length === 0
                ? <p className="muted pad-y center">{t('planner.noSessionsDay')}</p>
                : (byDate.get(day) || []).map((it, i) => (it.type === 's' ? <SessionBlock key={it.s.id} s={it.s} onClick={() => setEdit(it.s)} /> : <BusyBlock key={'b' + i} b={it.b} />))}
            </div>
          )}
          <div className="legend small" aria-hidden>
            <span><i className="lg-study" />{t('planner.legendStudy')}</span>
            <span><i className="lg-break" />{t('planner.legendBreak')}</span>
            <span><i className="lg-act" />{t('week.lgAct')}</span>
          </div>
        </Card>
      )}

      <Modal open={availOpen} onClose={() => setAvailOpen(false)} title={t('week.title')} size="xl">
        <WeekSchedule compact onSaved={() => { setAvailOpen(false); if (pendingTasks.length) generate(); }} />
      </Modal>
      {edit && <SessionModal s={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

type Item = { type: 's'; s: PlanSession } | { type: 'b'; b: Busy };

function BusyBlock({ b, compact }: { b: Busy; compact?: boolean }) {
  const { t } = useI18n();
  const Icon = (KIND_ICON as any)[b.kind] || LuCalendarDays;
  return (
    <div className={cx('sess sess-busy', compact && 'compact')} title={`${b.name} ${b.start}–${b.end}`}>
      <span className="sess-time">{b.start}–{b.end}</span>
      <span className="sess-title"><Icon aria-hidden /> {b.name}</span>
      {!compact && <span className="sess-meta">{t(`week.kind.${b.kind}`)}</span>}
    </div>
  );
}

function SessionBlock({ s, onClick, compact }: { s: PlanSession; onClick: () => void; compact?: boolean }) {
  const { t } = useI18n();
  const missed = s.kind === 'study' && !s.completed && `${s.date}T${s.end}` < nowLocalStr();
  if (s.kind === 'break') {
    return (
      <div className={cx('sess sess-break', compact && 'compact')}>
        <LuCoffee aria-hidden /> <span>{s.start}–{s.end}</span>{!compact && <span className="muted">{t('sessionType.break')}</span>}
      </div>
    );
  }
  return (
    <button className={cx('sess', compact && 'compact', s.completed && 'done', missed && 'missed')} onClick={onClick}
      style={{ ['--subj' as any]: SUBJECT_COLORS[s.subject || 'other'] }}>
      <span className="sess-time">{s.start}–{s.end}</span>
      <span className="sess-title">{s.completed && <LuCircleCheck aria-hidden className="text-success" />} {s.title}</span>
      <span className="sess-meta">
        {t(`subjects.${s.subject}`)}{!compact && <> · {t(`sessionType.${s.sessionType}`)}</>}
      </span>
      {!compact && (s.isManual || missed) && <span className="row gap-sm">
        {s.isManual && <Badge>{t('planner.manualBadge')}</Badge>}
        {missed && <Badge tone="warning">{t('planner.missed')}</Badge>}
      </span>}
    </button>
  );
}

function SessionModal({ s, onClose }: { s: PlanSession; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { toast, confirm } = useUi();
  const [date, setDate] = useState(s.date);
  const [start, setStart] = useState(s.start);
  const [end, setEnd] = useState(s.end);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    if (start >= end) { setErrors({ end: t('errors.END_BEFORE_START') }); return; }
    setBusy(true);
    try {
      const r = await api(`/api/plan/sessions/${s.id}`, { method: 'PATCH', body: { date, start, end } });
      const note = r.activity ? t('planner.clashActivity', { name: r.activity }) : r.outsideHours ? t('planner.outsideHours') : '';
      toast(note ? `${t('planner.sessionUpdated')}. ${note}` : t('planner.sessionUpdated'), note ? 'info' : 'success');
      invalidate('plan', 'dashboard');
      onClose();
    } catch (e) {
      const fe = fieldErrors(e, t);
      setErrors(fe);
      if (!Object.keys(fe).length) toast(errorText(e, t), 'error');
    } finally { setBusy(false); }
  };
  const toggle = async () => {
    try {
      const r = await api(`/api/plan/sessions/${s.id}/complete`, { method: 'POST', body: { completed: !s.completed } });
      invalidate('plan', 'dashboard', 'priorities');
      onClose();
      if (r.suggestCompleteTask) {
        toast(t('planner.suggestComplete'), 'info', {
          label: t('tasks.complete'),
          onClick: async () => { await api(`/api/tasks/${r.suggestCompleteTask}/complete`, { method: 'POST', body: { completed: true } }); invalidateTaskData(); toast(t('tasks.markedDone')); },
        });
      } else toast(t(s.completed ? 'planner.sessionUndone' : 'planner.sessionDone'));
    } catch (e) { toast(errorText(e, t), 'error'); }
  };
  const remove = async () => {
    const ok = await confirm({ title: t('planner.deleteSessionTitle'), text: t('planner.deleteSessionText'), danger: true, confirmLabel: t('common.delete') });
    if (!ok) return;
    try { await api(`/api/plan/sessions/${s.id}`, { method: 'DELETE' }); toast(t('planner.sessionDeleted')); invalidate('plan', 'dashboard'); onClose(); }
    catch (e) { toast(errorText(e, t), 'error'); }
  };

  return (
    <Modal open onClose={onClose} title={t('planner.editSession')} size="sm"
      footer={<>
        <Button variant="ghost" className="danger-text" icon={<LuTrash2 />} onClick={remove}>{t('common.delete')}</Button>
        <Button icon={<LuCheck />} onClick={toggle}>{t(s.completed ? 'planner.markUndone' : 'planner.markDone')}</Button>
        <Button variant="primary" icon={<LuPencil />} onClick={save} loading={busy}>{t('common.save')}</Button>
      </>}>
      <div className="stack-sm">
        <div><b>{s.title}</b></div>
        <div className="row gap-sm wrap">
          {s.subject && <SubjectTag subject={s.subject} />}
          <Badge tone="purple">{t(`sessionType.${s.sessionType}`)}</Badge>
          <span className="muted small">{fmtDate(s.date, lang, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </div>
        <Field label={t('planner.date')} htmlFor="se-date"><Input id="se-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <div className="row-2">
          <Field label={t('planner.start')} error={errors.start} htmlFor="se-start"><Input id="se-start" type="time" value={start} onChange={(e) => { setStart(e.target.value); setErrors({}); }} /></Field>
          <Field label={t('planner.end')} error={errors.end} htmlFor="se-end"><Input id="se-end" type="time" value={end} onChange={(e) => { setEnd(e.target.value); setErrors({}); }} /></Field>
        </div>
      </div>
    </Modal>
  );
}
