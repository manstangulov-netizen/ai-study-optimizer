import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  LuBus, LuCalendar, LuCalendarX, LuCopy, LuDumbbell, LuGraduationCap, LuPalette, LuPencil, LuPlane, LuPlus, LuSchool, LuTimer, LuTrash2, LuTrophy, LuX, LuCheck,
} from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidate } from '../lib/api';
import { useAuth } from '../lib/app';
import { fmtDate, fmtDuration, fromMin, todayStr, toMin } from '../lib/format';
import { KINDS, ORDER, preset, validateSchedule, weekdayBreakdown, type Activity, type ActivityKind, type DayPlan, type Schedule, type Win } from '../lib/schedule';
import { Button, Field, IconButton, Input, Select, Skeleton, cx, errorText, useUi } from './ui';

export const KIND_ICON: Record<ActivityKind, typeof LuTrophy> = { section: LuTrophy, club: LuPalette, tutor: LuGraduationCap, gym: LuDumbbell, other: LuCalendar };
const SUGGEST: Record<ActivityKind, string[]> = {
  section: ['Грэпплинг', 'Футбол', 'Бокс', 'Плавание', 'Волейбол', 'Танцы', 'Борьба', 'Баскетбол'],
  club: ['Робототехника', 'Шахматы', 'Музыкальная школа', 'Рисование', 'Программирование', 'Театр'],
  tutor: ['Доп. английский', 'Репетитор по математике', 'Подготовка к ЕНТ', 'Подготовка к IELTS', 'Подготовка к SAT'],
  gym: ['Качалка', 'Спортзал', 'Пробежка'],
  other: ['Олимпиадная подготовка', 'Работа', 'Волонтёрство'],
};

/** "My week" editor: free time per day, recurring activities, study rhythm, exceptions — with live preview. */
export function WeekSchedule({ onSaved, compact }: { onSaved?: () => void; compact?: boolean }) {
  const { t, tl, lang } = useI18n();
  const { user, setUser } = useAuth();
  const { toast } = useUi();
  const [s, setS] = useState<Schedule | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [editAct, setEditAct] = useState<{ index: number | null; a: Activity } | null>(null);
  const short = tl<string[]>('weekdays.short');
  const long = tl<string[]>('weekdays.long');

  const load = () => api<{ schedule: Schedule }>('/api/schedule').then((r) => setS(r.schedule)).catch(() => setLoadErr(true));
  useEffect(() => { load(); }, []);

  const preview = useMemo(() => (s ? ORDER.map((d) => ({ d, ...weekdayBreakdown(s, d) })) : []), [s]);
  const weekTotal = preview.reduce((a, p) => a + p.capped, 0);

  if (loadErr) return <div className="error-box">{t('errors.generic')} <Button size="sm" onClick={() => { setLoadErr(false); load(); }}>{t('common.retry')}</Button></div>;
  if (!s) return <div className="stack-sm"><Skeleton h={40} /><Skeleton h={220} /><Skeleton h={120} /></div>;

  const setDay = (d: number, fn: (x: DayPlan) => DayPlan) => setS({ ...s, week: { ...s.week, [d]: fn(s.week[String(d)]) } });
  const copyDay = (from: number, to: number[]) => {
    const src = s.week[String(from)];
    const week = { ...s.week };
    for (const d of to) week[d] = { on: src.on, windows: src.windows.map((w) => ({ ...w })), limit: src.limit };
    setS({ ...s, week });
    toast(t('week.copied'), 'info');
  };

  const save = async () => {
    if (busy) return;
    const p = validateSchedule(s);
    setProblem(p);
    if (p) { toast(t('week.fixErrors'), 'error'); return; }
    setBusy(true);
    try {
      const r = await api<{ schedule: Schedule }>('/api/schedule', { method: 'PUT', body: s });
      setS(r.schedule);
      if (user) setUser({ ...user, scheduleSet: true, sessionMinutes: r.schedule.sessionMinutes, breakMinutes: r.schedule.breakMinutes });
      invalidate('dashboard', 'priorities', 'plan');
      toast(t('week.saved'));
      onSaved?.();
    } catch (e) { toast(errorText(e, t), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <div className={cx('week-editor', compact && 'compact')}>
      <div className="week-main">
        {/* 1. Free time */}
        <section className="wk-section">
          <header className="wk-head">
            <span className="wk-num">1</span>
            <div>
              <h3>{t('week.freeTitle')}</h3>
              <p className="muted small">{t('week.freeHint')}</p>
            </div>
          </header>
          <div className="row gap-sm wrap wk-presets">
            <span className="muted small">{t('week.presets')}:</span>
            <Button size="sm" icon={<LuSchool />} onClick={() => setS({ ...s, week: preset('first') })}>{t('week.presetFirst')}</Button>
            <Button size="sm" icon={<LuSchool />} onClick={() => setS({ ...s, week: preset('second') })}>{t('week.presetSecond')}</Button>
          </div>
          <div className="days">
            {ORDER.map((d) => {
              const day = s.week[String(d)];
              const bad = problem === `day:${d}`;
              return (
                <div key={d} className={cx('day-row', !day.on && 'off', bad && 'bad')}>
                  <label className="switch" title={t('week.studyThisDay')}>
                    <input type="checkbox" checked={day.on} onChange={(e) => setDay(d, (x) => ({ ...x, on: e.target.checked, windows: x.windows.length ? x.windows : [{ start: '15:00', end: '20:00' }] }))} aria-label={`${long[d]}: ${t('week.studyThisDay')}`} />
                    <span />
                  </label>
                  <b className="day-name">{short[d]}</b>
                  {day.on ? (
                    <div className="day-windows">
                      {day.windows.map((w, i) => (
                        <WindowInput key={i} w={w} label={long[d]}
                          onChange={(nw) => setDay(d, (x) => ({ ...x, windows: x.windows.map((y, j) => (j === i ? nw : y)) }))}
                          onRemove={day.windows.length > 1 ? () => setDay(d, (x) => ({ ...x, windows: x.windows.filter((_, j) => j !== i) })) : undefined} />
                      ))}
                      {day.windows.length < 4 && (
                        <button className="add-window" onClick={() => setDay(d, (x) => {
                          const last = x.windows[x.windows.length - 1];
                          const st = last ? Math.min(toMin(last.end) + 60, 22 * 60) : 15 * 60;
                          return { ...x, windows: [...x.windows, { start: fromMin(st), end: fromMin(Math.min(st + 120, 23 * 60 + 30)) }] };
                        })} title={t('week.addWindowHint')}><LuPlus aria-hidden /> {t('week.addWindow')}</button>
                      )}
                    </div>
                  ) : <span className="muted small day-off-label">{t('week.dayOff')}</span>}
                  {day.on && (
                    <label className="day-limit" title={t('week.limitHint')}>
                      <LuTimer aria-hidden />
                      <input type="number" min={0} max={960} step={15} placeholder={t('week.noLimit')} value={day.limit ?? ''}
                        onChange={(e) => setDay(d, (x) => ({ ...x, limit: e.target.value ? Math.max(0, Number(e.target.value)) : null }))}
                        aria-label={`${long[d]}: ${t('week.limitHint')}`} />
                      <span className="muted small">{t('common.minutes')}</span>
                    </label>
                  )}
                  <CopyMenu onCopy={(to) => copyDay(d, to.filter((x) => x !== d))} />
                </div>
              );
            })}
          </div>
        </section>

        {/* 2. Activities */}
        <section className="wk-section">
          <header className="wk-head">
            <span className="wk-num">2</span>
            <div>
              <h3>{t('week.actTitle')}</h3>
              <p className="muted small">{t('week.actHint')}</p>
            </div>
          </header>
          {s.activities.length === 0 && !editAct && <p className="muted small wk-empty">{t('week.actEmpty')}</p>}
          <ul className="acts">
            {s.activities.map((a, i) => {
              const Icon = KIND_ICON[a.kind] || LuCalendar;
              if (editAct?.index === i) return <li key={i}><ActivityForm initial={editAct.a} onCancel={() => setEditAct(null)} onSave={(na) => { setS({ ...s, activities: s.activities.map((x, j) => (j === i ? na : x)) }); setEditAct(null); }} /></li>;
              return (
                <li key={i} className={cx('act', problem === 'activity' && (!a.name.trim() || toMin(a.start) >= toMin(a.end)) && 'bad')}>
                  <span className={cx('act-ic', `k-${a.kind}`)} aria-hidden><Icon /></span>
                  <div className="act-main">
                    <b>{a.name}</b>
                    <span className="muted small">
                      {a.date ? fmtDate(a.date, lang, { weekday: 'short', day: 'numeric', month: 'short' }) : ORDER.filter((d) => a.days.includes(d)).map((d) => short[d]).join(', ')}
                      {' · '}{a.start}–{a.end}{' · '}{t(`week.kind.${a.kind}`)}
                    </span>
                  </div>
                  <IconButton label={t('common.edit')} onClick={() => setEditAct({ index: i, a })}><LuPencil /></IconButton>
                  <IconButton label={t('common.delete')} className="danger-hover" onClick={() => setS({ ...s, activities: s.activities.filter((_, j) => j !== i) })}><LuTrash2 /></IconButton>
                </li>
              );
            })}
          </ul>
          {editAct?.index === null
            ? <ActivityForm initial={editAct.a} onCancel={() => setEditAct(null)} onSave={(na) => { setS({ ...s, activities: [...s.activities, na] }); setEditAct(null); }} />
            : !editAct && <Button icon={<LuPlus />} onClick={() => setEditAct({ index: null, a: { name: '', kind: 'section', days: [1, 3, 5], date: null, start: '17:00', end: '18:30' } })}>{t('week.addActivity')}</Button>}
          <div className="travel">
            <LuBus aria-hidden />
            <span>{t('week.travel')}</span>
            <Select value={String(s.travelMinutes)} onChange={(e) => setS({ ...s, travelMinutes: Number(e.target.value) })} aria-label={t('week.travel')}>
              {[0, 10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m ? `${m} ${t('common.minutes')}` : t('week.noTravel')}</option>)}
            </Select>
            <span className="muted small">{t('week.travelHint')}</span>
          </div>
        </section>

        {/* 3. Rhythm */}
        <section className="wk-section">
          <header className="wk-head">
            <span className="wk-num">3</span>
            <div>
              <h3>{t('week.rhythmTitle')}</h3>
              <p className="muted small">{t('week.rhythmHint')}</p>
            </div>
          </header>
          <div className="row-2">
            <Field label={t('planner.availSession')} htmlFor="wk-sess">
              <Select id="wk-sess" value={String(s.sessionMinutes)} onChange={(e) => setS({ ...s, sessionMinutes: Number(e.target.value) })}>
                {[25, 30, 40, 45, 50, 60, 75, 90].map((m) => <option key={m} value={m}>{m} {t('common.minutes')}</option>)}
              </Select>
            </Field>
            <Field label={t('planner.availBreak')} htmlFor="wk-brk">
              <Select id="wk-brk" value={String(s.breakMinutes)} onChange={(e) => setS({ ...s, breakMinutes: Number(e.target.value) })}>
                {[0, 5, 10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} {t('common.minutes')}</option>)}
              </Select>
            </Field>
          </div>
        </section>

        {/* 4. Exceptions */}
        <section className="wk-section">
          <header className="wk-head">
            <span className="wk-num">4</span>
            <div>
              <h3>{t('week.excTitle')}</h3>
              <p className="muted small">{t('week.excHint')}</p>
            </div>
          </header>
          <Exceptions s={s} setS={setS} problem={problem} />
        </section>
      </div>

      {/* Live preview */}
      <aside className="week-preview" aria-label={t('week.previewTitle')}>
        <div className="wp-head">
          <h3>{t('week.previewTitle')}</h3>
          <span className="wp-total"><b>{fmtDuration(weekTotal, t)}</b> <span className="muted small">{t('week.perWeek')}</span></span>
        </div>
        <div className="wp-scale" aria-hidden><span>06</span><span>10</span><span>14</span><span>18</span><span>22</span></div>
        <ul className="wp-rows">
          {preview.map((p) => (
            <li key={p.d} className={cx(!p.on && 'off')}>
              <span className="wp-day">{short[p.d]}</span>
              <div className="wp-track">
                {p.windows.map(([a, b], i) => <i key={'w' + i} className="wp-win" style={pos(a, b)} />)}
                {p.free.map(([a, b], i) => <i key={'f' + i} className="wp-free" style={pos(a, b)} title={`${fromMin(a)}–${fromMin(b)}`} />)}
                {p.acts.map((x, i) => <i key={'a' + i} className="wp-act" style={pos(toMin(x.start), toMin(x.end))} title={`${x.name} ${x.start}–${x.end}`} />)}
              </div>
              <span className="wp-sum">{p.on ? fmtDuration(p.capped, t) : '—'}</span>
            </li>
          ))}
        </ul>
        <div className="legend small">
          <span><i className="lg-free" />{t('week.lgFree')}</span>
          <span><i className="lg-act" />{t('week.lgAct')}</span>
          <span><i className="lg-win" />{t('week.lgTravel')}</span>
        </div>
        {weekTotal < 300 && <p className="small wp-warn">{t('week.lowTime')}</p>}
        <Button variant="primary" size="lg" className="w-full" icon={<LuCheck />} loading={busy} onClick={save}>{t('week.save')}</Button>
      </aside>
    </div>
  );
}

const DAY_START = 6 * 60, DAY_END = 24 * 60;
function pos(a: number, b: number) {
  const s = Math.max(a, DAY_START), e = Math.min(b, DAY_END);
  return { left: `${((s - DAY_START) / (DAY_END - DAY_START)) * 100}%`, width: `${(Math.max(0, e - s) / (DAY_END - DAY_START)) * 100}%` };
}

function WindowInput({ w, onChange, onRemove, label }: { w: Win; onChange: (w: Win) => void; onRemove?: () => void; label: string }) {
  const { t } = useI18n();
  return (
    <span className={cx('win', toMin(w.start) >= toMin(w.end) && 'bad')}>
      <input type="time" value={w.start} onChange={(e) => onChange({ ...w, start: e.target.value })} aria-label={`${label}: ${t('week.from')}`} />
      <span aria-hidden>–</span>
      <input type="time" value={w.end} onChange={(e) => onChange({ ...w, end: e.target.value })} aria-label={`${label}: ${t('week.to')}`} />
      {onRemove && <button onClick={onRemove} aria-label={t('common.delete')}><LuX /></button>}
    </span>
  );
}

function CopyMenu({ onCopy }: { onCopy: (to: number[]) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, [open]);
  const pick = (to: number[]) => { setOpen(false); onCopy(to); };
  return (
    <div className="copy-menu" ref={ref}>
      <IconButton label={t('week.copyTo')} onClick={() => setOpen((o) => !o)}><LuCopy /></IconButton>
      {open && (
        <div className="popover menu-pop" role="menu">
          <div className="menu-user"><b className="small">{t('week.copyTo')}</b></div>
          <button className="menu-item" onClick={() => pick([1, 2, 3, 4, 5])}>{t('week.copyWeekdays')}</button>
          <button className="menu-item" onClick={() => pick([0, 6])}>{t('week.copyWeekend')}</button>
          <button className="menu-item" onClick={() => pick([0, 1, 2, 3, 4, 5, 6])}>{t('week.copyAll')}</button>
        </div>
      )}
    </div>
  );
}

function ActivityForm({ initial, onSave, onCancel }: { initial: Activity; onSave: (a: Activity) => void; onCancel: () => void }) {
  const { t, tl } = useI18n();
  const [a, setA] = useState<Activity>(initial);
  const [err, setErr] = useState<Record<string, string>>({});
  const short = tl<string[]>('weekdays.short');
  const once = !!a.date;
  const submit = () => {
    const e: Record<string, string> = {};
    if (!a.name.trim()) e.name = t('errors.TITLE_REQUIRED');
    if (toMin(a.start) >= toMin(a.end)) e.end = t('errors.END_BEFORE_START');
    if (!a.date && !a.days.length) e.days = t('week.pickDays');
    setErr(e);
    if (Object.keys(e).length) return;
    onSave({ ...a, name: a.name.trim() });
  };
  return (
    <div className="act-form">
      <div className="kind-chips" role="group" aria-label={t('week.kindLabel')}>
        {KINDS.map((k) => {
          const Icon = KIND_ICON[k];
          return <button key={k} type="button" className={cx('chip', a.kind === k && 'on')} aria-pressed={a.kind === k} onClick={() => setA({ ...a, kind: k })}><Icon aria-hidden /> {t(`week.kind.${k}`)}</button>;
        })}
      </div>
      <Field label={t('week.actName')} error={err.name} htmlFor="act-name">
        <Input id="act-name" list="act-suggest" value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} placeholder={SUGGEST[a.kind][0]} maxLength={60} autoFocus />
        <datalist id="act-suggest">{SUGGEST[a.kind].map((x) => <option key={x} value={x} />)}</datalist>
      </Field>
      <div className="row gap-sm wrap">
        <button type="button" className={cx('chip', !once && 'on')} onClick={() => setA({ ...a, date: null })}>{t('week.weekly')}</button>
        <button type="button" className={cx('chip', once && 'on')} onClick={() => setA({ ...a, date: a.date || todayStr() })}>{t('week.once')}</button>
      </div>
      {once ? (
        <Field label={t('planner.date')} htmlFor="act-date"><Input id="act-date" type="date" value={a.date || ''} onChange={(e) => setA({ ...a, date: e.target.value })} /></Field>
      ) : (
        <Field label={t('planner.availDays')} error={err.days}>
          <div className="day-chips">
            {ORDER.map((d) => (
              <button key={d} type="button" className={cx('chip', a.days.includes(d) && 'on')} aria-pressed={a.days.includes(d)}
                onClick={() => setA({ ...a, days: a.days.includes(d) ? a.days.filter((x) => x !== d) : [...a.days, d] })}>{short[d]}</button>
            ))}
          </div>
        </Field>
      )}
      <div className="row-2">
        <Field label={t('planner.start')} htmlFor="act-s"><Input id="act-s" type="time" value={a.start} onChange={(e) => setA({ ...a, start: e.target.value })} /></Field>
        <Field label={t('planner.end')} error={err.end} htmlFor="act-e"><Input id="act-e" type="time" value={a.end} onChange={(e) => setA({ ...a, end: e.target.value })} /></Field>
      </div>
      <div className="row end gap-sm">
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button variant="primary" icon={<LuCheck />} onClick={submit}>{t('week.actDone')}</Button>
      </div>
    </div>
  );
}

function Exceptions({ s, setS, problem }: { s: Schedule; setS: (s: Schedule) => void; problem: string | null }) {
  const { t, lang } = useI18n();
  const [blockedNew, setBlockedNew] = useState('');
  const [vFrom, setVFrom] = useState('');
  const [vTo, setVTo] = useState('');
  return (
    <div className="exc">
      <Sub icon={<LuCalendarX />} title={t('week.blockedTitle')} hint={t('week.blockedHint')}>
        <div className="blocked">
          {s.blockedDates.map((d) => (
            <span key={d} className="chip on">
              {fmtDate(d, lang, { weekday: 'short', day: 'numeric', month: 'short' })}
              <button type="button" aria-label={t('common.delete')} onClick={() => setS({ ...s, blockedDates: s.blockedDates.filter((x) => x !== d) })}><LuX /></button>
            </span>
          ))}
          <span className="row gap-sm">
            <Input type="date" min={todayStr()} value={blockedNew} onChange={(e) => setBlockedNew(e.target.value)} aria-label={t('planner.availBlockedAdd')} />
            <Button size="sm" icon={<LuPlus />} disabled={!blockedNew} onClick={() => { if (!s.blockedDates.includes(blockedNew)) setS({ ...s, blockedDates: [...s.blockedDates, blockedNew].sort() }); setBlockedNew(''); }}>{t('planner.availBlockedAdd')}</Button>
          </span>
        </div>
      </Sub>
      <Sub icon={<LuPlane />} title={t('week.vacTitle')} hint={t('week.vacHint')}>
        <div className="blocked">
          {s.vacations.map((v, i) => (
            <span key={i} className={cx('chip on', problem === 'vacation' && v.from > v.to && 'bad')}>
              {fmtDate(v.from, lang)} – {fmtDate(v.to, lang)}
              <button type="button" aria-label={t('common.delete')} onClick={() => setS({ ...s, vacations: s.vacations.filter((_, j) => j !== i) })}><LuX /></button>
            </span>
          ))}
          <span className="row gap-sm wrap">
            <Input type="date" value={vFrom} onChange={(e) => setVFrom(e.target.value)} aria-label={t('week.from')} />
            <Input type="date" value={vTo} min={vFrom} onChange={(e) => setVTo(e.target.value)} aria-label={t('week.to')} />
            <Button size="sm" icon={<LuPlus />} disabled={!vFrom || !vTo || vFrom > vTo} onClick={() => { setS({ ...s, vacations: [...s.vacations, { from: vFrom, to: vTo }] }); setVFrom(''); setVTo(''); }}>{t('week.addVac')}</Button>
          </span>
        </div>
        <div className="row gap-sm wrap mt8">
          <span className="small muted">{t('week.vacWindows')}:</span>
          {s.holidayWindows.map((w, i) => (
            <WindowInput key={i} w={w} label={t('week.vacTitle')}
              onChange={(nw) => setS({ ...s, holidayWindows: s.holidayWindows.map((x, j) => (j === i ? nw : x)) })}
              onRemove={s.holidayWindows.length > 1 ? () => setS({ ...s, holidayWindows: s.holidayWindows.filter((_, j) => j !== i) }) : undefined} />
          ))}
          {s.holidayWindows.length < 4 && <button className="add-window" onClick={() => setS({ ...s, holidayWindows: [...s.holidayWindows, { start: '17:00', end: '19:00' }] })}><LuPlus aria-hidden /> {t('week.addWindow')}</button>}
        </div>
      </Sub>
    </div>
  );
}

function Sub({ icon, title, hint, children }: { icon: ReactNode; title: string; hint: string; children: ReactNode }) {
  return (
    <div className="exc-block">
      <div className="exc-head"><span aria-hidden>{icon}</span><div><b>{title}</b><p className="muted small">{hint}</p></div></div>
      {children}
    </div>
  );
}
