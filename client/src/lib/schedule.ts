import { toMin } from './format';

export interface Win { start: string; end: string }
export interface DayPlan { on: boolean; windows: Win[]; limit: number | null }
export type ActivityKind = 'section' | 'club' | 'tutor' | 'gym' | 'other';
export interface Activity { id?: number; name: string; kind: ActivityKind; days: number[]; date: string | null; start: string; end: string }
export interface Schedule {
  week: Record<string, DayPlan>;
  activities: Activity[];
  travelMinutes: number;
  blockedDates: string[];
  vacations: { from: string; to: string }[];
  holidayWindows: Win[];
  sessionMinutes: number;
  breakMinutes: number;
  scheduleSet?: boolean;
}

export const ORDER = [1, 2, 3, 4, 5, 6, 0];
export const KINDS: ActivityKind[] = ['section', 'club', 'tutor', 'gym', 'other'];

type Iv = [number, number];
export function subtract(free: Iv[], busy: Iv[]): Iv[] {
  let out = free;
  for (const [bs, be] of busy) out = out.flatMap(([s, e]) => (be <= s || bs >= e ? [[s, e]] : [[s, bs], [be, e]].filter(([x, y]) => y - x > 0)) as Iv[]);
  return out;
}

/** Same rules as the server planner: windows minus recurring activities (with travel), gaps < 15 min dropped. */
export function weekdayBreakdown(s: Schedule, dow: number) {
  const day = s.week[String(dow)];
  const windows: Iv[] = day?.on ? day.windows.map((w) => [toMin(w.start), toMin(w.end)] as Iv).filter(([a, b]) => b > a) : [];
  const acts = s.activities.filter((a) => !a.date && a.days.includes(dow));
  const busy = acts.map((a) => [toMin(a.start), toMin(a.end)] as Iv);
  const busyTravel = acts.map((a) => [toMin(a.start) - s.travelMinutes, toMin(a.end) + s.travelMinutes] as Iv);
  const free = subtract(windows, busyTravel).filter(([a, b]) => b - a >= 15);
  const total = free.reduce((sum, [a, b]) => sum + b - a, 0);
  const capped = day?.limit ? Math.min(day.limit, total) : total;
  return { on: !!day?.on, windows, free, busy, acts, total, capped };
}

/** Typical templates so nobody has to start from an empty form. */
export function preset(kind: 'first' | 'second'): Record<string, DayPlan> {
  const w: Record<string, DayPlan> = {};
  for (let d = 0; d < 7; d++) {
    if (d >= 1 && d <= 5) {
      w[d] = kind === 'first'
        ? { on: true, windows: [{ start: '15:00', end: '20:30' }], limit: null }
        : { on: true, windows: [{ start: '08:00', end: '12:00' }, { start: '19:00', end: '21:30' }], limit: null };
    } else if (d === 6) w[d] = { on: true, windows: [{ start: '11:00', end: '19:00' }], limit: 240 };
    else w[d] = { on: true, windows: [{ start: '12:00', end: '18:00' }], limit: 180 };
  }
  return w;
}

export function validateSchedule(s: Schedule): string | null {
  for (const d of ORDER) {
    const day = s.week[String(d)];
    if (!day.on) continue;
    for (const w of day.windows) if (!w.start || !w.end || toMin(w.start) >= toMin(w.end)) return `day:${d}`;
  }
  for (const a of s.activities) {
    if (!a.name.trim() || toMin(a.start) >= toMin(a.end) || (!a.date && !a.days.length)) return 'activity';
  }
  for (const w of s.holidayWindows) if (toMin(w.start) >= toMin(w.end)) return 'holiday';
  for (const v of s.vacations) if (!v.from || !v.to || v.from > v.to) return 'vacation';
  return null;
}
