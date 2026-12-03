import { db } from './db.ts';
import { addDays, dayOfWeek, toMin, safeJson } from './util.ts';

/**
 * "My week" — when a student is free for homework.
 *  - week[dow]      : free windows for each weekday (several per day: e.g. 2nd shift = morning + evening)
 *  - activities     : recurring (days) or one-off (date) busy blocks — sections, clubs, tutors, gym…
 *  - travelMinutes  : buffer before/after every activity (getting there and back)
 *  - blockedDates   : whole days with no studying
 *  - vacations      : date ranges that use holidayWindows instead of the weekday windows
 */
export interface Window { start: string; end: string }
export interface DayPlan { on: boolean; windows: Window[]; limit: number | null }
export type Week = Record<string, DayPlan>;
export interface Activity { id?: number; name: string; kind: string; days: number[]; date: string | null; start: string; end: string }

export const MIN_GAP = 15;

/** A typical 1st-shift week; used until the student fills in their own. */
export function defaultWeek(): Week {
  const w: Week = {};
  for (let d = 0; d < 7; d++) {
    if (d >= 1 && d <= 5) w[d] = { on: true, windows: [{ start: '15:00', end: '20:00' }], limit: null };
    else if (d === 6) w[d] = { on: true, windows: [{ start: '11:00', end: '19:00' }], limit: null };
    else w[d] = { on: true, windows: [{ start: '12:00', end: '18:00' }], limit: 180 };
  }
  return w;
}

export interface Availability {
  week: Week;
  activities: Activity[];
  travel: number;
  blocked: Set<string>;
  vacations: { from: string; to: string }[];
  holidayWindows: Window[];
  sessionMinutes: number;
  breakMinutes: number;
}

export function loadActivities(userId: number): Activity[] {
  return (db.prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY start').all(userId) as any[]).map((a) => ({
    id: a.id, name: a.name, kind: a.kind, days: safeJson<number[]>(a.days, []), date: a.date, start: a.start, end: a.end,
  }));
}

export function availabilityFromUser(u: any): Availability {
  return {
    week: safeJson<Week | null>(u.week_schedule, null) || defaultWeek(),
    activities: loadActivities(u.id),
    travel: u.travel_minutes ?? 15,
    blocked: new Set(safeJson<string[]>(u.blocked_dates, [])),
    vacations: safeJson<{ from: string; to: string }[]>(u.vacations, []),
    holidayWindows: safeJson<Window[]>(u.holiday_windows, [{ start: '11:00', end: '19:00' }]),
    sessionMinutes: u.session_minutes,
    breakMinutes: u.break_minutes,
  };
}

const merge = (iv: [number, number][]) => {
  const s = [...iv].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
};
export function subtract(free: [number, number][], busy: [number, number][]) {
  let out = free;
  for (const [bs, be] of busy) {
    out = out.flatMap(([s, e]) => (be <= s || bs >= e ? [[s, e]] : [[s, bs], [be, e]].filter(([x, y]) => y - x > 0)) as [number, number][]);
  }
  return out;
}

export const isVacation = (a: Availability, date: string) => a.vacations.some((v) => date >= v.from && date <= v.to);

/** Base windows (before activities) and the optional daily cap. */
function baseFor(a: Availability, date: string): { windows: [number, number][]; limit: number | null } {
  if (a.blocked.has(date)) return { windows: [], limit: null };
  if (isVacation(a, date)) return { windows: merge(a.holidayWindows.map((w) => [toMin(w.start), toMin(w.end)])), limit: null };
  const day = a.week[String(dayOfWeek(date))];
  if (!day || !day.on) return { windows: [], limit: null };
  return { windows: merge(day.windows.map((w) => [toMin(w.start), toMin(w.end)])), limit: day.limit && day.limit > 0 ? day.limit : null };
}

/** Activities that take place on a date (without travel buffer). */
export function activitiesOn(a: Availability, date: string): Activity[] {
  const dow = dayOfWeek(date);
  return a.activities.filter((x) => (x.date ? x.date === date : x.days.includes(dow)));
}

/** Free study intervals [startMin, endMin] for a date: windows minus activities (incl. travel), gaps < 15 min dropped. */
export function freeIntervals(a: Availability, date: string): [number, number][] {
  const base = baseFor(a, date);
  if (!base.windows.length) return [];
  const busy = activitiesOn(a, date).map((x) => [toMin(x.start) - a.travel, toMin(x.end) + a.travel] as [number, number]);
  return subtract(base.windows, busy).filter(([s, e]) => e - s >= MIN_GAP);
}

export function dayCapacity(a: Availability, date: string): number {
  const total = freeIntervals(a, date).reduce((sum, [s, e]) => sum + e - s, 0);
  const { limit } = baseFor(a, date);
  return limit ? Math.min(limit, total) : total;
}
export const dayLimit = (a: Availability, date: string) => baseFor(a, date).limit;

/** Study minutes available between two local date-times ('YYYY-MM-DDTHH:mm'). */
export function studyMinutesUntil(a: Availability, nowLocal: string, deadlineLocal: string): number {
  if (deadlineLocal <= nowLocal) return 0;
  let total = 0;
  let date = nowLocal.slice(0, 10);
  const lastDate = deadlineLocal.slice(0, 10);
  for (let i = 0; i < 120 && date <= lastDate; i++, date = addDays(date, 1)) {
    let iv = freeIntervals(a, date);
    if (!iv.length) continue;
    if (date === nowLocal.slice(0, 10)) iv = subtract(iv, [[0, toMin(nowLocal.slice(11))]]);
    if (date === lastDate) iv = subtract(iv, [[toMin(deadlineLocal.slice(11)), 24 * 60]]);
    const sum = iv.reduce((s, [x, y]) => s + y - x, 0);
    const limit = dayLimit(a, date);
    total += limit ? Math.min(limit, sum) : sum;
  }
  return total;
}

export function hasAnyStudyTime(a: Availability): boolean {
  for (let d = 0; d < 7; d++) {
    const day = a.week[String(d)];
    if (day?.on && day.windows.some((w) => toMin(w.end) - toMin(w.start) >= MIN_GAP)) return true;
  }
  return a.vacations.length > 0;
}
