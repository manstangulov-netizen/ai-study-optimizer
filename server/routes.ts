import { z } from 'zod';
import { db, tx } from './db.ts';
import { HttpError, validate, type Router } from './http.ts';
import { getUser } from './auth.ts';
import { activitiesOn, availabilityFromUser, freeIntervals } from './availability.ts';
import { scoreTask } from './priorities.ts';
import { findOverlap, generatePlan } from './planner.ts';
import { DIFFICULTIES, PRIORITIES, SUBJECTS, TASK_TYPES, addDays, dayOfWeek, diffDays, nowLocal, toMin } from './util.ts';

const dateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'DEADLINE_INVALID')
  .refine((s) => !Number.isNaN(Date.parse(s + ':00Z')), 'DEADLINE_INVALID');
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'DATE_INVALID');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'TIME_INVALID');

const taskSchema = z.object({
  title: z.string().trim().min(1, 'TITLE_REQUIRED').max(120, 'TITLE_TOO_LONG'),
  subject: z.enum(SUBJECTS, { errorMap: () => ({ message: 'SUBJECT_REQUIRED' }) }),
  description: z.string().max(2000, 'DESCRIPTION_TOO_LONG').default(''),
  deadline: dateTime,
  durationMinutes: z.coerce.number().int('DURATION_INVALID').min(5, 'DURATION_MIN').max(1440, 'DURATION_MAX'),
  difficulty: z.enum(DIFFICULTIES),
  priority: z.enum(PRIORITIES),
  taskType: z.enum(TASK_TYPES),
});

export function taskOut(t: any) {
  return {
    id: t.id, title: t.title, subject: t.subject, description: t.description, deadline: t.deadline,
    durationMinutes: t.duration_minutes, difficulty: t.difficulty, priority: t.priority, taskType: t.task_type,
    smartOverride: t.smart_override, completed: !!t.completed, completedAt: t.completed_at, isDemo: !!t.is_demo,
    createdAt: t.created_at, updatedAt: t.updated_at,
  };
}
function sessionOut(s: any) {
  return {
    id: s.id, taskId: s.task_id, date: s.date, start: s.start, end: s.end, kind: s.kind, sessionType: s.session_type,
    subject: s.subject, title: s.title, completed: !!s.completed, isManual: !!s.is_manual,
  };
}
function ownTask(userId: number, id: string) {
  const t = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(Number(id), userId);
  if (!t) throw new HttpError(404, 'NOT_FOUND');
  return t as any;
}
const minutesOf = (s: any) => toMin(s.end) - toMin(s.start);

export function registerRoutes(r: Router) {
  // ---------------- Tasks ----------------
  r.get('/api/tasks', (ctx) => {
    const rows = db.prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY completed, deadline').all(ctx.userId!);
    return { tasks: rows.map(taskOut) };
  });

  r.post('/api/tasks', (ctx) => {
    const b = validate(taskSchema, ctx.body);
    const ts = new Date().toISOString();
    const info = db.prepare(`INSERT INTO tasks (user_id, title, subject, description, deadline, duration_minutes, difficulty,
      priority, task_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ctx.userId!, b.title, b.subject, b.description, b.deadline, b.durationMinutes, b.difficulty, b.priority, b.taskType, ts, ts);
    return { task: taskOut(db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid)) };
  });

  r.put('/api/tasks/:id', (ctx) => {
    const t = ownTask(ctx.userId!, ctx.params.id);
    const b = validate(taskSchema, ctx.body);
    db.prepare(`UPDATE tasks SET title=?, subject=?, description=?, deadline=?, duration_minutes=?, difficulty=?, priority=?,
      task_type=?, updated_at=? WHERE id = ?`)
      .run(b.title, b.subject, b.description, b.deadline, b.durationMinutes, b.difficulty, b.priority, b.taskType, new Date().toISOString(), t.id);
    // keep planned session labels in sync
    db.prepare('UPDATE plan_sessions SET title = ?, subject = ? WHERE task_id = ?').run(b.title, b.subject, t.id);
    return { task: taskOut(db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id)) };
  });

  r.post('/api/tasks/:id/complete', (ctx) => {
    const t = ownTask(ctx.userId!, ctx.params.id);
    const b = validate(z.object({ completed: z.boolean() }), ctx.body);
    const u = getUser(ctx.userId!);
    db.prepare('UPDATE tasks SET completed = ?, completed_at = ?, updated_at = ? WHERE id = ?')
      .run(b.completed ? 1 : 0, b.completed ? nowLocal(u.timezone) : null, new Date().toISOString(), t.id);
    if (b.completed) {
      // future uncompleted sessions for a finished task are no longer needed
      db.prepare('DELETE FROM plan_sessions WHERE task_id = ? AND completed = 0 AND date >= ?').run(t.id, nowLocal(u.timezone).slice(0, 10));
    }
    return { task: taskOut(db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id)) };
  });

  r.patch('/api/tasks/:id/override', (ctx) => {
    const t = ownTask(ctx.userId!, ctx.params.id);
    const b = validate(z.object({ level: z.enum(['low', 'medium', 'high']).nullable() }), ctx.body);
    db.prepare('UPDATE tasks SET smart_override = ? WHERE id = ?').run(b.level, t.id);
    return { task: taskOut(db.prepare('SELECT * FROM tasks WHERE id = ?').get(t.id)) };
  });

  r.delete('/api/tasks/:id', (ctx) => {
    const t = ownTask(ctx.userId!, ctx.params.id);
    db.prepare('DELETE FROM tasks WHERE id = ?').run(t.id);
    return { ok: true };
  });

  // ---------------- Smart priorities ----------------
  r.get('/api/priorities', (ctx) => {
    const u = getUser(ctx.userId!);
    const avail = availabilityFromUser(u);
    const now = nowLocal(u.timezone);
    const done = doneMinutesMap(ctx.userId!);
    const rows = db.prepare('SELECT * FROM tasks WHERE user_id = ? AND completed = 0').all(ctx.userId!) as any[];
    const items = rows.map((t) => ({ task: taskOut(t), result: scoreTask(t, now, avail, done.get(t.id) || 0) }))
      .sort((a, b) => b.result.score - a.result.score);
    return { items, now };
  });

  // ---------------- Planner ----------------
  r.get('/api/plan', (ctx) => {
    const u = getUser(ctx.userId!);
    const today = nowLocal(u.timezone).slice(0, 10);
    const from = ctx.query.get('from') || addDays(today, -7);
    const to = ctx.query.get('to') || addDays(today, 28);
    validate(z.object({ from: dateOnly, to: dateOnly }), { from, to });
    const rows = db.prepare('SELECT * FROM plan_sessions WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date, start')
      .all(ctx.userId!, from, to);
    // activities (sections, clubs…) shown as busy blocks in the calendar
    const avail = availabilityFromUser(u);
    const busy: { date: string; start: string; end: string; name: string; kind: string }[] = [];
    for (let d = from, i = 0; d <= to && i < 62; d = addDays(d, 1), i++) {
      for (const a of activitiesOn(avail, d)) busy.push({ date: d, start: a.start, end: a.end, name: a.name, kind: a.kind });
    }
    return { sessions: rows.map(sessionOut), busy, generatedAt: u.plan_generated_at, outdated: planOutdated(u), today, scheduleSet: !!u.schedule_set };
  });

  r.post('/api/plan/generate', (ctx) => {
    const result = generatePlan(ctx.userId!);
    return result;
  });

  r.delete('/api/plan', (ctx) => {
    const u = getUser(ctx.userId!);
    const today = nowLocal(u.timezone).slice(0, 10);
    db.prepare('DELETE FROM plan_sessions WHERE user_id = ? AND completed = 0 AND date >= ?').run(ctx.userId!, today);
    db.prepare('UPDATE users SET plan_generated_at = NULL WHERE id = ?').run(ctx.userId!);
    return { ok: true };
  });

  r.patch('/api/plan/sessions/:id', (ctx) => {
    const s = db.prepare('SELECT * FROM plan_sessions WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), ctx.userId!) as any;
    if (!s) throw new HttpError(404, 'NOT_FOUND');
    const b = validate(z.object({ date: dateOnly, start: hhmm, end: hhmm })
      .refine((v) => v.start < v.end, { message: 'END_BEFORE_START', path: ['end'] })
      .refine((v) => toMin(v.end) - toMin(v.start) >= 5, { message: 'SESSION_TOO_SHORT', path: ['end'] }), ctx.body);
    if (findOverlap(ctx.userId!, b.date, b.start, b.end, s.id)) throw new HttpError(409, 'SESSION_OVERLAP', undefined, { start: 'SESSION_OVERLAP' });
    db.prepare('UPDATE plan_sessions SET date = ?, start = ?, end = ?, is_manual = 1 WHERE id = ?').run(b.date, b.start, b.end, s.id);
    const u = getUser(ctx.userId!);
    const avail = availabilityFromUser(u);
    const st = toMin(b.start), en = toMin(b.end);
    const outside = !freeIntervals(avail, b.date).some(([fs, fe]) => fs <= st && en <= fe);
    const clash = activitiesOn(avail, b.date).find((x) => toMin(x.start) < en && toMin(x.end) > st);
    return { session: sessionOut(db.prepare('SELECT * FROM plan_sessions WHERE id = ?').get(s.id)), outsideHours: outside, activity: clash?.name ?? null };
  });

  r.post('/api/plan/sessions/:id/complete', (ctx) => {
    const s = db.prepare('SELECT * FROM plan_sessions WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), ctx.userId!) as any;
    if (!s) throw new HttpError(404, 'NOT_FOUND');
    const b = validate(z.object({ completed: z.boolean() }), ctx.body);
    const u = getUser(ctx.userId!);
    db.prepare('UPDATE plan_sessions SET completed = ?, completed_at = ? WHERE id = ?').run(b.completed ? 1 : 0, b.completed ? nowLocal(u.timezone) : null, s.id);
    let taskDone = false;
    if (s.task_id && b.completed) {
      const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(s.task_id) as any;
      const done = doneMinutesMap(ctx.userId!).get(s.task_id) || 0;
      taskDone = !!t && !t.completed && done >= t.duration_minutes;
    }
    return { session: sessionOut(db.prepare('SELECT * FROM plan_sessions WHERE id = ?').get(s.id)), suggestCompleteTask: taskDone ? s.task_id : null };
  });

  r.delete('/api/plan/sessions/:id', (ctx) => {
    const s = db.prepare('SELECT * FROM plan_sessions WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), ctx.userId!) as any;
    if (!s) throw new HttpError(404, 'NOT_FOUND');
    db.prepare('DELETE FROM plan_sessions WHERE id = ?').run(s.id);
    return { ok: true };
  });

  // ---------------- Dashboard & analytics ----------------
  r.get('/api/dashboard', (ctx) => dashboard(ctx.userId!));

  // ---------------- Demo data ----------------
  r.post('/api/demo', (ctx) => {
    const u = getUser(ctx.userId!);
    const has = db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE user_id = ? AND is_demo = 1').get(u.id) as any;
    if (has.n > 0) throw new HttpError(409, 'DEMO_ALREADY_LOADED');
    loadDemo(u);
    return { ok: true };
  });
  r.delete('/api/demo', (ctx) => {
    db.prepare('DELETE FROM tasks WHERE user_id = ? AND is_demo = 1').run(ctx.userId!);
    return { ok: true };
  });
}

function doneMinutesMap(userId: number) {
  const rows = db.prepare(`SELECT task_id, start, end FROM plan_sessions WHERE user_id = ? AND completed = 1 AND kind = 'study' AND task_id IS NOT NULL`).all(userId) as any[];
  const m = new Map<number, number>();
  for (const r of rows) m.set(r.task_id, (m.get(r.task_id) || 0) + minutesOf(r));
  return m;
}

function planOutdated(u: any): boolean {
  if (!u.plan_generated_at) return false;
  const row = db.prepare('SELECT MAX(updated_at) AS m FROM tasks WHERE user_id = ?').get(u.id) as any;
  return !!row?.m && row.m > u.plan_generated_at;
}

function dashboard(userId: number) {
  const u = getUser(userId);
  const now = nowLocal(u.timezone);
  const today = now.slice(0, 10);
  const in7 = addDays(today, 7) + 'T23:59';
  const tasks = db.prepare('SELECT * FROM tasks WHERE user_id = ?').all(userId) as any[];
  const sessions = db.prepare('SELECT * FROM plan_sessions WHERE user_id = ? AND kind = ?').all(userId, 'study') as any[];

  const pending = tasks.filter((t) => !t.completed);
  const overdue = pending.filter((t) => t.deadline <= now);
  const counts = {
    total: tasks.length,
    completed: tasks.length - pending.length,
    pending: pending.length - overdue.length,
    overdue: overdue.length,
    upcoming: pending.filter((t) => t.deadline > now && t.deadline <= in7).length,
  };

  const plannedToday = new Set(sessions.filter((s) => s.date === today && !s.completed && s.task_id).map((s) => s.task_id));
  const todayTasks = tasks
    .filter((t) => t.deadline.slice(0, 10) === today || plannedToday.has(t.id) || (t.completed && t.completed_at?.slice(0, 10) === today))
    .sort((a, b) => a.completed - b.completed || (a.deadline < b.deadline ? -1 : 1))
    .map((t) => ({ ...taskOut(t), plannedToday: plannedToday.has(t.id) }));

  // last 7 days
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(today, -i);
    week.push({
      date: d,
      completed: tasks.filter((t) => t.completed && t.completed_at?.slice(0, 10) === d).length,
      studyMinutes: sessions.filter((s) => s.completed && s.date === d).reduce((a, s) => a + minutesOf(s), 0),
    });
  }
  // current calendar week (Mon–Sun) completion
  const dow = (dayOfWeek(today) + 6) % 7;
  const monday = addDays(today, -dow);
  const sunday = addDays(monday, 6);
  const dueThisWeek = tasks.filter((t) => t.deadline.slice(0, 10) >= monday && t.deadline.slice(0, 10) <= sunday);
  const weekCompletion = dueThisWeek.length ? Math.round((dueThisWeek.filter((t) => t.completed).length / dueThisWeek.length) * 100) : null;

  // subjects
  const subjects = SUBJECTS.map((s) => {
    const ts = tasks.filter((t) => t.subject === s);
    return { subject: s, total: ts.length, completed: ts.filter((t) => t.completed).length, pending: ts.filter((t) => !t.completed).length };
  });

  // trend: last 8 weeks (Mon-based)
  const trend = [];
  for (let w = 7; w >= 0; w--) {
    const start = addDays(monday, -7 * w);
    const end = addDays(start, 6);
    trend.push({
      weekStart: start,
      completed: tasks.filter((t) => t.completed && t.completed_at && t.completed_at.slice(0, 10) >= start && t.completed_at.slice(0, 10) <= end).length,
      sessions: sessions.filter((s) => s.completed && s.date >= start && s.date <= end).length,
      overdueCreated: tasks.filter((t) => t.deadline.slice(0, 10) >= start && t.deadline.slice(0, 10) <= end && t.deadline <= now && (!t.completed || (t.completed_at && t.completed_at > t.deadline))).length,
    });
  }
  const sessionsCompleted = sessions.filter((s) => s.completed).length;
  const studyMinutesTotal = sessions.filter((s) => s.completed).reduce((a, s) => a + minutesOf(s), 0);

  // recommendations — derived only from the user's real data
  const recs: { key: string; params?: Record<string, any>; taskId?: number }[] = [];
  const avail = availabilityFromUser(u);
  if (overdue.length) recs.push({ key: 'overdue', params: { count: overdue.length } });
  for (const t of pending.filter((t) => (t.task_type === 'test' || t.task_type === 'exam') && t.deadline > now)
    .sort((a, b) => (a.deadline < b.deadline ? -1 : 1))) {
    const days = diffDays(today, t.deadline);
    if (days <= 3) { recs.push({ key: t.task_type === 'exam' ? 'exam_soon' : 'test_soon', params: { subject: t.subject, days, title: t.title }, taskId: t.id }); break; }
  }
  const hard = pending.find((t) => t.difficulty === 'hard' && t.deadline > now && diffDays(today, t.deadline) <= 2 && t.task_type !== 'test' && t.task_type !== 'exam');
  if (hard) recs.push({ key: 'hard_soon', params: { subject: hard.subject, title: hard.title }, taskId: hard.id });
  // clusters of deadlines within a 2-day window
  const future = pending.filter((t) => t.deadline > now).sort((a, b) => (a.deadline < b.deadline ? -1 : 1));
  for (let i = 0; i < future.length; i++) {
    const group = future.filter((t) => { const d = diffDays(future[i].deadline, t.deadline); return d >= 0 && d <= 1; });
    if (group.length >= 3) { recs.push({ key: 'cluster', params: { count: group.length, date: future[i].deadline.slice(0, 10) } }); break; }
  }
  const plannedIds = new Set(sessions.filter((s) => s.date >= today).map((s) => s.task_id));
  const large = future.find((t) => t.duration_minutes >= 120 && diffDays(today, t.deadline) <= 7 && !plannedIds.has(t.id));
  if (large) recs.push({ key: 'split_large', params: { subject: large.subject, title: large.title, minutes: large.duration_minutes }, taskId: large.id });
  const backlog = subjects.filter((s) => s.pending >= 3).sort((a, b) => b.pending - a.pending)[0];
  if (backlog) recs.push({ key: 'subject_backlog', params: { subject: backlog.subject, count: backlog.pending } });
  if (pending.length && (!u.plan_generated_at || planOutdated(u))) recs.push({ key: u.plan_generated_at ? 'plan_outdated' : 'generate_plan' });
  if (!u.schedule_set) recs.push({ key: 'set_schedule' });
  if (!recs.length && tasks.length) recs.push({ key: 'all_good' });

  const notifications = [
    ...overdue.map((t) => ({ id: `overdue-${t.id}-${t.deadline}`, kind: 'overdue', taskId: t.id, title: t.title, subject: t.subject, deadline: t.deadline })),
    ...pending.filter((t) => t.deadline > now && diffDays(today, t.deadline) <= 1)
      .map((t) => ({ id: `soon-${t.id}-${t.deadline}`, kind: 'due_soon', taskId: t.id, title: t.title, subject: t.subject, deadline: t.deadline })),
    ...(planOutdated(u) ? [{ id: `plan-${u.plan_generated_at}`, kind: 'plan_outdated' }] : []),
  ];

  return {
    now, counts, todayTasks, week, weekCompletion, subjects, trend, recommendations: recs.slice(0, 5),
    sessionsCompleted, studyMinutesTotal, notifications,
    hasDemo: tasks.some((t) => t.is_demo), planGeneratedAt: u.plan_generated_at,
  };
}

function loadDemo(u: any) {
  const now = nowLocal(u.timezone);
  const today = now.slice(0, 10);
  const lang = u.language === 'en' ? 'en' : 'ru';
  const d = (days: number, time = '09:00') => `${addDays(today, days)}T${time}`;
  const L = (ru: string, en: string) => (lang === 'ru' ? ru : en);
  const demo: [string, string, string, string, number, string, string, string, boolean?][] = [
    [L('Контрольная по кинематике', 'Kinematics test'), 'physics', L('Равноускоренное движение, графики скорости', 'Uniform acceleration, velocity graphs'), d(2), 150, 'hard', 'high', 'test'],
    [L('Квадратные уравнения — №214–230', 'Quadratic equations — #214–230'), 'algebra', L('Решить чётные номера', 'Solve the even-numbered problems'), d(1, '08:30'), 50, 'medium', 'medium', 'homework'],
    [L('Эссе: My future profession', 'Essay: My future profession'), 'english', L('180–220 слов, проверить времена', '180–220 words, check tenses'), d(3), 60, 'medium', 'medium', 'homework'],
    [L('Проект «Экосистема озера Бурабай»', 'Project: Burabay lake ecosystem'), 'biology', L('Презентация на 10 слайдов', '10-slide presentation'), d(8, '14:00'), 240, 'hard', 'high', 'project'],
    [L('Повторить подобие треугольников', 'Revise similar triangles'), 'geometry', '', d(5), 45, 'medium', 'low', 'revision'],
    [L('СОР: Казахское ханство', 'Summative: the Kazakh Khanate'), 'kz_history', L('Даты, ханы, ключевые события XV–XVIII вв.', 'Dates, khans, key events of the 15th–18th c.'), d(4), 90, 'medium', 'high', 'test'],
    [L('Задачи на Python: циклы', 'Python exercises: loops'), 'cs', L('5 задач из учебника', '5 textbook exercises'), d(6), 60, 'easy', 'low', 'homework'],
    [L('Анализ стихотворения Лермонтова', 'Analyse a Lermontov poem'), 'russian_lit', '', d(-1, '18:00'), 40, 'medium', 'medium', 'homework'],
    [L('Периодическая таблица: группы', 'Periodic table: groups'), 'chemistry', '', d(-2), 30, 'easy', 'low', 'homework', true],
    [L('Контурная карта: Евразия', 'Outline map: Eurasia'), 'geography', '', d(-3), 35, 'easy', 'low', 'homework', true],
    [L('Итоговый экзамен по алгебре', 'Algebra final exam'), 'algebra', L('Все темы четверти', 'All topics of the term'), d(12), 300, 'hard', 'high', 'exam'],
  ];
  const ts = new Date().toISOString();
  tx(() => {
    const ins = db.prepare(`INSERT INTO tasks (user_id, title, subject, description, deadline, duration_minutes, difficulty, priority, task_type,
      completed, completed_at, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`);
    demo.forEach(([title, subject, desc, deadline, dur, diff, pri, type, done], i) => {
      ins.run(u.id, title, subject, desc, deadline, dur, diff, pri, type, done ? 1 : 0, done ? `${addDays(today, -(i % 3) - 2)}T19:30` : null, ts, ts);
    });
  });
}
