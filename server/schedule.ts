import { z } from 'zod';
import { db, tx } from './db.ts';
import { validate, HttpError, type Router } from './http.ts';
import { getUser } from './auth.ts';
import { availabilityFromUser, type Week } from './availability.ts';
import { toMin } from './util.ts';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'TIME_INVALID');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'DATE_INVALID');
const windowSchema = z.object({ start: time, end: time }).refine((w) => toMin(w.start) < toMin(w.end), { message: 'END_BEFORE_START', path: ['end'] });
const daySchema = z.object({
  on: z.boolean(),
  windows: z.array(windowSchema).max(4, 'TOO_MANY_WINDOWS'),
  limit: z.number().int().min(0).max(960).nullable().default(null),
});
export const ACTIVITY_KINDS = ['section', 'club', 'tutor', 'gym', 'other'] as const;
const activitySchema = z.object({
  name: z.string().trim().min(1, 'TITLE_REQUIRED').max(60, 'TITLE_TOO_LONG'),
  kind: z.enum(ACTIVITY_KINDS).default('other'),
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  date: date.nullable().default(null),
  start: time,
  end: time,
}).refine((a) => toMin(a.start) < toMin(a.end), { message: 'END_BEFORE_START', path: ['end'] })
  .refine((a) => a.date || a.days.length > 0, { message: 'DAYS_REQUIRED', path: ['days'] });

const scheduleSchema = z.object({
  week: z.record(z.string().regex(/^[0-6]$/), daySchema),
  activities: z.array(activitySchema).max(60),
  travelMinutes: z.number().int().min(0).max(120),
  blockedDates: z.array(date).max(366).default([]),
  vacations: z.array(z.object({ from: date, to: date }).refine((v) => v.from <= v.to, { message: 'END_BEFORE_START', path: ['to'] })).max(20).default([]),
  holidayWindows: z.array(windowSchema).min(1).max(4),
  sessionMinutes: z.number().int().min(15).max(180),
  breakMinutes: z.number().int().min(0).max(60),
});

export function scheduleOut(u: any) {
  const a = availabilityFromUser(u);
  return {
    week: a.week, activities: a.activities, travelMinutes: a.travel, blockedDates: [...a.blocked].sort(),
    vacations: a.vacations, holidayWindows: a.holidayWindows, sessionMinutes: a.sessionMinutes, breakMinutes: a.breakMinutes,
    scheduleSet: !!u.schedule_set,
  };
}

export function registerScheduleRoutes(r: Router) {
  r.get('/api/schedule', (ctx) => ({ schedule: scheduleOut(getUser(ctx.userId!)) }));

  r.put('/api/schedule', (ctx) => {
    const b = validate(scheduleSchema, ctx.body);
    const week: Week = {};
    for (let d = 0; d < 7; d++) {
      const day = b.week[String(d)];
      if (!day) throw new HttpError(400, 'VALIDATION_ERROR', undefined, { week: 'VALIDATION_ERROR' });
      week[d] = { on: day.on, windows: [...day.windows].sort((x, y) => x.start.localeCompare(y.start)), limit: day.limit || null };
    }
    tx(() => {
      db.prepare(`UPDATE users SET week_schedule = ?, travel_minutes = ?, blocked_dates = ?, vacations = ?, holiday_windows = ?,
        session_minutes = ?, break_minutes = ?, schedule_set = 1 WHERE id = ?`).run(
        JSON.stringify(week), b.travelMinutes, JSON.stringify([...new Set(b.blockedDates)].sort()), JSON.stringify(b.vacations),
        JSON.stringify(b.holidayWindows), b.sessionMinutes, b.breakMinutes, ctx.userId!,
      );
      db.prepare('DELETE FROM activities WHERE user_id = ?').run(ctx.userId!);
      const ins = db.prepare('INSERT INTO activities (user_id, name, kind, days, date, start, end) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const a of b.activities) {
        ins.run(ctx.userId!, a.name, a.kind, JSON.stringify(a.date ? [] : [...new Set(a.days)].sort()), a.date, a.start, a.end);
      }
    });
    return { schedule: scheduleOut(getUser(ctx.userId!)) };
  });
}
