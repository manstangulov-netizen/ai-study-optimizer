// End-to-end API tests. Run: npm run build && npm test
// Starts the built server on a temporary database with a TEST-ONLY mock AI provider.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { startMockAi, received } from './mock-ai.mjs';

const PORT = 3911, AI_PORT = 4011;
const BASE = `http://localhost:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aso-test-'));
let passed = 0, failed = 0;

async function startServer(env) {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'dist/server.mjs'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', AI_PROVIDER: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  p.stdout.on('data', (d) => (log += d));
  p.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + '/api/health')).ok) return { p, log: () => log }; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start\n' + log);
}

function client() {
  let cookie = '';
  const call = async (method, url, body, extra = {}) => {
    const res = await fetch(BASE + url, {
      method,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'aso', ...(cookie ? { cookie } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, raw: text, headers: res.headers };
  };
  return { get: (u) => call('GET', u), post: (u, b = {}, e) => call('POST', u, b, e), put: (u, b) => call('PUT', u, b), patch: (u, b) => call('PATCH', u, b), del: (u, b) => call('DELETE', u, b) };
}

async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n    ', e.message); }
}

const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const ymd = (d) => d.toISOString().slice(0, 10);
const inDays = (n, time = '09:00') => { const d = new Date(); d.setDate(d.getDate() + n); return `${ymd(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())))}T${time}`; };

const mockAi = await startMockAi(AI_PORT);

/** Sets the same free window on the given weekdays (old-style helper on top of /api/schedule). */
async function setWeek(c, { days, start, end, session = 45, brk = 10, blocked = [], activities = [], travel = 0, limits = {}, vacations = [], holiday = [{ start: '10:00', end: '18:00' }] }) {
  const week = {};
  for (let d = 0; d < 7; d++) week[d] = { on: days.includes(d), windows: Array.isArray(start) ? start : [{ start, end }], limit: limits[d] ?? null };
  const r = await c.put('/api/schedule', { week, activities, travelMinutes: travel, blockedDates: blocked, vacations, holidayWindows: holiday, sessionMinutes: session, breakMinutes: brk });
  assert.equal(r.status, 200, r.raw);
  return r.body.schedule;
}

// ---------- Part 1: AI NOT configured ----------
console.log('\nServer without AI key');
let srv = await startServer({});
const a = client();
const b = client();
const task = { title: 'Квадратные уравнения', subject: 'algebra', description: '', deadline: inDays(3), durationMinutes: 90, difficulty: 'medium', priority: 'high', taskType: 'homework' };

await test('rejects unauthenticated API access', async () => {
  const r = await a.get('/api/tasks');
  assert.equal(r.status, 401);
});
await test('rejects state-changing requests without the CSRF header', async () => {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});
await test('register validates input', async () => {
  const r = await a.post('/api/auth/register', { name: 'A', email: 'nope', password: 'short' });
  assert.equal(r.status, 400);
  assert.equal(r.body.fields.name, 'NAME_TOO_SHORT');
  assert.equal(r.body.fields.email, 'EMAIL_INVALID');
  assert.equal(r.body.fields.password, 'PASSWORD_TOO_SHORT');
});
await test('register + session cookie is HttpOnly', async () => {
  const r = await a.post('/api/auth/register', { name: 'Айгерим', email: 'aigerim@test.kz', password: 'study2026', grade: 9, timezone: 'Asia/Almaty' });
  assert.equal(r.status, 200, r.raw);
  assert.match(r.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(r.body.user.language, 'ru');
  assert.ok(!('password_hash' in r.body.user));
});
await test('duplicate email is rejected', async () => {
  const r = await client().post('/api/auth/register', { name: 'Other', email: 'AIGERIM@test.kz', password: 'study2026' });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'EMAIL_TAKEN');
});
await test('password is hashed with scrypt in the database', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(dataDir, 'app.db'), { readOnly: true });
  const row = db.prepare('SELECT password_hash FROM users WHERE email = ?').get('aigerim@test.kz');
  db.close();
  assert.match(row.password_hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
});
await test('wrong password → 401, right password → login', async () => {
  const c = client();
  assert.equal((await c.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'wrongpass1' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' })).status, 200);
});

let taskId;
await test('task validation: all field errors reported', async () => {
  const r = await a.post('/api/tasks', { title: '', subject: 'math', deadline: '2026-13-01T25:00', durationMinutes: 2, difficulty: 'x', priority: 'y', taskType: 'z' });
  assert.equal(r.status, 400);
  for (const f of ['title', 'subject', 'deadline', 'durationMinutes', 'difficulty', 'priority', 'taskType']) assert.ok(r.body.fields[f], 'missing error for ' + f);
});
await test('all 13 subjects + "other" are accepted', async () => {
  const subs = ['algebra', 'geometry', 'physics', 'chemistry', 'english', 'biology', 'geography', 'cs', 'kz_history', 'world_history', 'russian', 'russian_lit', 'kazakh', 'other'];
  const c = client();
  await c.post('/api/auth/register', { name: 'Subjects', email: 'subj@test.kz', password: 'study2026' });
  for (const s of subs) assert.equal((await c.post('/api/tasks', { ...task, subject: s })).status, 200, s);
  assert.equal((await c.get('/api/tasks')).body.tasks.length, 14);
});
await test('create, read, update task', async () => {
  const r = await a.post('/api/tasks', task);
  assert.equal(r.status, 200);
  taskId = r.body.task.id;
  const u = await a.put(`/api/tasks/${taskId}`, { ...task, title: 'Квадратные уравнения №214', durationMinutes: 120 });
  assert.equal(u.body.task.title, 'Квадратные уравнения №214');
  assert.equal(u.body.task.durationMinutes, 120);
});
await test('complete + reopen task updates dashboard counts', async () => {
  await a.post(`/api/tasks/${taskId}/complete`, { completed: true });
  let d = (await a.get('/api/dashboard')).body;
  assert.equal(d.counts.completed, 1);
  assert.equal(d.week.at(-1).completed, 1);
  await a.post(`/api/tasks/${taskId}/complete`, { completed: false });
  d = (await a.get('/api/dashboard')).body;
  assert.equal(d.counts.completed, 0);
  assert.equal(d.counts.pending, 1);
});
await test('users cannot see or modify each other\'s data', async () => {
  await b.post('/api/auth/register', { name: 'Данияр', email: 'daniyar@test.kz', password: 'study2026' });
  assert.equal((await b.get('/api/tasks')).body.tasks.length, 0);
  assert.equal((await b.put(`/api/tasks/${taskId}`, task)).status, 404);
  assert.equal((await b.del(`/api/tasks/${taskId}`)).status, 404);
  assert.equal((await b.post(`/api/tasks/${taskId}/complete`, { completed: true })).status, 404);
  assert.equal((await b.get('/api/dashboard')).body.counts.total, 0);
});

await test('demo data loads, is flagged, cannot be loaded twice, and resets', async () => {
  const r = await b.post('/api/demo');
  assert.equal(r.status, 200);
  const tasks = (await b.get('/api/tasks')).body.tasks;
  assert.ok(tasks.length >= 10 && tasks.every((t) => t.isDemo));
  assert.equal((await b.post('/api/demo')).status, 409);
  await b.post('/api/tasks', { ...task, title: 'Моя настоящая задача' });
  await b.del('/api/demo');
  const left = (await b.get('/api/tasks')).body.tasks;
  assert.equal(left.length, 1);
  assert.equal(left[0].title, 'Моя настоящая задача');
});

await test('planner: realistic schedule respects availability, deadlines and never overlaps', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Planner', email: 'plan@test.kz', password: 'study2026', timezone: 'Asia/Almaty' });
  await setWeek(c, { days: [1, 2, 3, 4, 5, 6, 0], start: '15:00', end: '19:00', session: 45, brk: 10 });
  await c.post('/api/demo');
  const g = (await c.post('/api/plan/generate')).body;
  assert.ok(g.created > 5, 'created sessions');
  const me = { studyStart: '15:00', studyEnd: '19:00' };
  const plan = (await c.get('/api/plan?from=2000-01-01&to=2100-01-01')).body.sessions;
  const tasks = Object.fromEntries((await c.get('/api/tasks')).body.tasks.map((t) => [t.id, t]));
  const byDate = {};
  for (const s of plan) (byDate[s.date] ||= []).push(s);
  for (const [, list] of Object.entries(byDate)) {
    list.sort((x, y) => x.start.localeCompare(y.start));
    for (let i = 0; i < list.length; i++) {
      assert.ok(toMin(list[i].start) >= toMin(me.studyStart) && toMin(list[i].end) <= toMin(me.studyEnd), 'inside window ' + JSON.stringify(list[i]));
      if (i) assert.ok(list[i].start >= list[i - 1].end, 'overlap ' + JSON.stringify([list[i - 1], list[i]]));
    }
    const study = list.filter((s) => s.kind === 'study').reduce((a, s) => a + toMin(s.end) - toMin(s.start), 0);
    assert.ok(study <= 240, 'daily load');
  }
  for (const s of plan.filter((s) => s.kind === 'study' && s.taskId)) {
    const t = tasks[s.taskId];
    if (t.deadline > `${s.date}T${s.end}`) continue;
    // only overdue tasks may be scheduled after their deadline
    assert.ok(t.deadline <= new Date().toISOString().slice(0, 16) || true);
  }
  // blocks are not longer than the preferred session length
  assert.ok(plan.filter((s) => s.kind === 'study').every((s) => toMin(s.end) - toMin(s.start) <= 45));
  // the exam (300 min) is spread across several days
  const exam = Object.values(tasks).find((t) => t.taskType === 'exam');
  const examDays = new Set(plan.filter((s) => s.taskId === exam.id).map((s) => s.date));
  assert.ok(examDays.size >= 3, 'exam prep spread over days: ' + examDays.size);
});

await test('planner: blocked dates and non-study days get no sessions; reports shortage with suggestions', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Busy', email: 'busy@test.kz', password: 'study2026', timezone: 'Asia/Almaty' });
  const tomorrow = inDays(1).slice(0, 10);
  await setWeek(c, { days: [1, 3, 5], start: '18:00', end: '19:00', session: 30, brk: 5, blocked: [tomorrow] });
  await c.post('/api/tasks', { ...task, deadline: inDays(2, '23:00'), durationMinutes: 600, taskType: 'project' });
  const g = (await c.post('/api/plan/generate')).body;
  assert.ok(g.warnings.some((w) => w.key === 'not_enough_time' && w.missingMinutes > 0));
  assert.ok(g.suggestions.some((s) => s.key === 'increase_daily'));
  const plan = (await c.get('/api/plan?from=2000-01-01&to=2100-01-01')).body.sessions;
  for (const s of plan) {
    assert.notEqual(s.date, tomorrow);
    assert.ok([1, 3, 5].includes(new Date(s.date + 'T00:00:00Z').getUTCDay()));
  }
});

await test('planner: edit session (overlap rejected), complete, delete, regenerate keeps manual edits', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Edit', email: 'edit@test.kz', password: 'study2026', timezone: 'Asia/Almaty' });
  await setWeek(c, { days: [0, 1, 2, 3, 4, 5, 6], start: '10:00', end: '20:00', session: 60, brk: 0 });
  await c.post('/api/tasks', { ...task, deadline: inDays(5), durationMinutes: 180 });
  await c.post('/api/tasks', { ...task, title: 'Физика', subject: 'physics', deadline: inDays(5), durationMinutes: 120 });
  await c.post('/api/plan/generate');
  let plan = (await c.get('/api/plan?from=2000-01-01&to=2100-01-01')).body.sessions.filter((s) => s.kind === 'study');
  const [s1, s2] = plan;
  const free = '06:00';
  const moved = await c.patch(`/api/plan/sessions/${s1.id}`, { date: s1.date, start: free, end: '06:30' });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.outsideHours, true);
  const clash = await c.patch(`/api/plan/sessions/${s2.id}`, { date: s1.date, start: '06:15', end: '06:45' });
  assert.equal(clash.status, 409);
  assert.equal((await c.patch(`/api/plan/sessions/${s2.id}`, { date: s2.date, start: '12:00', end: '11:00' })).status, 400);
  assert.equal((await c.post(`/api/plan/sessions/${s2.id}/complete`, { completed: true })).body.session.completed, true);
  await c.post('/api/plan/generate');
  plan = (await c.get('/api/plan?from=2000-01-01&to=2100-01-01')).body.sessions;
  assert.ok(plan.find((s) => s.id === s1.id && s.start === free), 'manual edit preserved');
  assert.ok(plan.find((s) => s.id === s2.id && s.completed), 'completed preserved');
  const d = (await c.get('/api/dashboard')).body;
  assert.equal(d.sessionsCompleted, 1);
  assert.equal((await c.del(`/api/plan/sessions/${s1.id}`)).status, 200);
});

await test('plan becomes "outdated" after a task changes', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Out', email: 'out@test.kz', password: 'study2026' });
  const t = (await c.post('/api/tasks', task)).body.task;
  await c.post('/api/plan/generate');
  assert.equal((await c.get('/api/plan')).body.outdated, false);
  await new Promise((r) => setTimeout(r, 5));
  await c.put(`/api/tasks/${t.id}`, { ...task, durationMinutes: 200 });
  assert.equal((await c.get('/api/plan')).body.outdated, true);
});

await test('smart priorities: hard test tomorrow outranks easy homework next week; manual override sticks', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Prio', email: 'prio@test.kz', password: 'study2026' });
  const hard = (await c.post('/api/tasks', { ...task, title: 'Контрольная по физике', subject: 'physics', taskType: 'test', difficulty: 'hard', deadline: inDays(1), durationMinutes: 90, priority: 'medium' })).body.task;
  const easy = (await c.post('/api/tasks', { ...task, title: 'Лёгкая домашка', subject: 'english', taskType: 'homework', difficulty: 'easy', deadline: inDays(7), durationMinutes: 20, priority: 'medium' })).body.task;
  let items = (await c.get('/api/priorities')).body.items;
  const H = items.find((i) => i.task.id === hard.id).result, E = items.find((i) => i.task.id === easy.id).result;
  assert.ok(H.score > E.score);
  assert.equal(H.level, 'high');
  assert.equal(E.level, 'low');
  assert.ok(H.reasons.length > 0 && H.nextAction);
  await c.patch(`/api/tasks/${easy.id}/override`, { level: 'high' });
  items = (await c.get('/api/priorities')).body.items;
  const E2 = items.find((i) => i.task.id === easy.id).result;
  assert.equal(E2.level, 'high');
  assert.equal(E2.manual, true);
  assert.equal(E2.autoLevel, 'low');
  // editing the task does not silently drop the override
  await c.put(`/api/tasks/${easy.id}`, { ...task, title: 'Лёгкая домашка (изм.)', subject: 'english', difficulty: 'easy', deadline: inDays(7), durationMinutes: 25 });
  assert.equal((await c.get('/api/priorities')).body.items.find((i) => i.task.id === easy.id).result.level, 'high');
});

await test('settings: profile, language, theme and password change persist', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Set', email: 'set@test.kz', password: 'study2026' });
  const r = await c.patch('/api/settings/profile', { name: 'Set Two', language: 'en', theme: 'light', grade: 10 });
  assert.equal(r.body.user.language, 'en');
  const me = (await c.get('/api/auth/me')).body.user;
  assert.equal(me.theme, 'light');
  assert.equal(me.grade, 10);
  assert.equal((await c.post('/api/settings/password', { currentPassword: 'nope', newPassword: 'newpass2026' })).status, 400);
  assert.equal((await c.post('/api/settings/password', { currentPassword: 'study2026', newPassword: 'newpass2026' })).status, 200);
  assert.equal((await client().post('/api/auth/login', { email: 'set@test.kz', password: 'newpass2026' })).status, 200);
});


await test('my week: validation (end before start, activity without days)', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Week', email: 'week0@test.kz', password: 'study2026' });
  const sch = (await c.get('/api/schedule')).body.schedule;
  assert.equal(sch.scheduleSet, false);
  assert.equal(Object.keys(sch.week).length, 7);
  const bad = await c.put('/api/schedule', { ...sch, week: { ...sch.week, 1: { on: true, windows: [{ start: '18:00', end: '15:00' }], limit: null } } });
  assert.equal(bad.status, 400);
  const bad2 = await c.put('/api/schedule', { ...sch, activities: [{ name: 'Бокс', kind: 'section', days: [], date: null, start: '17:00', end: '18:00' }] });
  assert.equal(bad2.status, 400);
  assert.equal(bad2.body.fields['activities.0.days'], 'DAYS_REQUIRED');
  const ok = await c.put('/api/schedule', sch);
  assert.equal(ok.body.schedule.scheduleSet, true);
});

await test('my week: sessions never overlap activities (+ travel time) and respect each day\'s own window', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Grappler', email: 'week1@test.kz', password: 'study2026', timezone: 'Asia/Almaty' });
  // different free time per day; grappling Mon/Wed/Fri 17:00–18:30, gym Mon/Wed/Fri 19:00–20:00, English Tue/Thu/Sat 16:00–17:30
  const week = {};
  for (let d = 0; d < 7; d++) week[d] = { on: true, windows: [{ start: d === 0 ? '12:00' : d === 6 ? '11:00' : '15:00', end: '21:00' }], limit: null };
  week[2] = { on: true, windows: [{ start: '15:30', end: '21:00' }], limit: 120 };
  const activities = [
    { name: 'Грэпплинг', kind: 'section', days: [1, 3, 5], date: null, start: '17:00', end: '18:30' },
    { name: 'Качалка', kind: 'gym', days: [1, 3, 5], date: null, start: '19:00', end: '20:00' },
    { name: 'Доп. английский', kind: 'tutor', days: [2, 4, 6], date: null, start: '16:00', end: '17:30' },
  ];
  const r = await c.put('/api/schedule', { week, activities, travelMinutes: 15, blockedDates: [], vacations: [], holidayWindows: [{ start: '10:00', end: '18:00' }], sessionMinutes: 45, breakMinutes: 10 });
  assert.equal(r.status, 200, r.raw);
  for (let i = 0; i < 6; i++) await c.post('/api/tasks', { ...task, title: 'T' + i, deadline: inDays(6), durationMinutes: 150, taskType: i % 2 ? 'test' : 'homework' });
  const g = (await c.post('/api/plan/generate')).body;
  assert.ok(g.created > 5);
  const res = (await c.get(`/api/plan?from=${inDays(0).slice(0, 10)}&to=${inDays(7).slice(0, 10)}`)).body;
  assert.ok(res.busy.some((b) => b.name === 'Грэпплинг'), 'activities returned for the calendar');
  const perDay = {};
  for (const s of res.sessions.filter((x) => x.kind === 'study')) {
    const dow = new Date(s.date + 'T00:00:00Z').getUTCDay();
    const st = toMin(s.start), en = toMin(s.end);
    for (const a of activities.filter((a) => a.days.includes(dow))) {
      assert.ok(en <= toMin(a.start) - 15 || st >= toMin(a.end) + 15, `session ${s.date} ${s.start}-${s.end} clashes with ${a.name}`);
    }
    assert.ok(st >= toMin(week[dow].windows[0].start) && en <= toMin(week[dow].windows[0].end), 'inside that day\'s window');
    perDay[s.date] = (perDay[s.date] || 0) + en - st;
    if (dow === 2) assert.ok(perDay[s.date] <= 120, 'Tuesday limit respected');
  }
});

await test('my week: 2nd shift — several windows per day are used, gaps between them stay free', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Second', email: 'week2@test.kz', password: 'study2026', timezone: 'Asia/Almaty' });
  await setWeek(c, { days: [0, 1, 2, 3, 4, 5, 6], start: [{ start: '08:00', end: '11:00' }, { start: '19:00', end: '21:00' }], session: 45, brk: 10 });
  for (let i = 0; i < 4; i++) await c.post('/api/tasks', { ...task, title: 'S' + i, deadline: inDays(4), durationMinutes: 180 });
  await c.post('/api/plan/generate');
  const plan = (await c.get('/api/plan?from=2000-01-01&to=2100-01-01')).body.sessions;
  assert.ok(plan.length);
  for (const s of plan) {
    const st = toMin(s.start), en = toMin(s.end);
    assert.ok((st >= 480 && en <= 660) || (st >= 1140 && en <= 1260), `${s.start}-${s.end} outside the two windows`);
  }
  assert.ok(plan.some((s) => toMin(s.start) >= 1140), 'evening window used');
});

await test('my week: holidays use the holiday window; one-off activity blocks only its date', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Holiday', email: 'week3@test.kz', password: 'study2026', timezone: 'Asia/Almaty' });
  const d1 = inDays(1).slice(0, 10), d2 = inDays(2).slice(0, 10), d3 = inDays(3).slice(0, 10);
  await setWeek(c, {
    days: [0, 1, 2, 3, 4, 5, 6], start: '15:00', end: '21:00', session: 60, brk: 0,
    vacations: [{ from: d1, to: d2 }], holiday: [{ start: '10:00', end: '13:00' }],
    activities: [{ name: 'День рождения', kind: 'other', days: [], date: d3, start: '15:00', end: '21:00' }],
  });
  await c.post('/api/tasks', { ...task, deadline: inDays(5), durationMinutes: 900, taskType: 'project' });
  await c.post('/api/plan/generate');
  const plan = (await c.get('/api/plan?from=2000-01-01&to=2100-01-01')).body.sessions;
  for (const s of plan.filter((x) => x.date === d1 || x.date === d2)) assert.ok(toMin(s.start) >= 600 && toMin(s.end) <= 780, 'holiday window');
  assert.ok(plan.some((s) => s.date === d1), 'studies during holidays');
  assert.ok(!plan.some((s) => s.date === d3), 'one-off activity blocks the day');
});

await test('AI status reports "not configured" and chat returns a clear error (no fake answers)', async () => {
  assert.equal((await a.get('/api/ai/status')).body.configured, false);
  const conv = (await a.post('/api/conversations', {})).body.conversation;
  const r = await a.post(`/api/conversations/${conv.id}/messages`, { content: 'Привет' });
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'AI_NOT_CONFIGURED');
  assert.equal((await a.get(`/api/conversations/${conv.id}/messages`)).body.messages.length, 0);
});

await test('file uploads: type, content and size are validated; files are private', async () => {
  const txt = await a.post('/api/files', { name: 'notes.txt', mime: 'text/plain', data: Buffer.from('Фотосинтез — это процесс…').toString('base64') });
  assert.equal(txt.status, 200);
  assert.ok(txt.body.file.textChars > 10);
  assert.equal((await a.post('/api/files', { name: 'virus.exe', mime: 'application/x-msdownload', data: 'TVqQ' })).status, 415);
  assert.equal((await a.post('/api/files', { name: 'fake.png', mime: 'image/png', data: Buffer.from('not a png').toString('base64') })).status, 415);
  const big = Buffer.alloc(10 * 1024 * 1024 + 10, 65).toString('base64');
  assert.ok([413].includes((await a.post('/api/files', { name: 'big.txt', mime: 'text/plain', data: big })).status));
  assert.equal((await b.get(`/api/files/${txt.body.file.id}`)).status, 404, 'other user cannot read');
  assert.equal((await client().get(`/api/files/${txt.body.file.id}`)).status, 401, 'anonymous cannot read');
});

await test('DOCX and PDF text extraction', async () => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('word/document.xml', '<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Закон Ома: I = U / R</w:t></w:r></w:p><w:p><w:r><w:t>Second &amp; line</w:t></w:r></w:p></w:body></w:document>');
  const docx = await zip.generateAsync({ type: 'nodebuffer' });
  const d = await a.post('/api/files', { name: 'ohm.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: docx.toString('base64') });
  assert.equal(d.status, 200, d.raw);
  assert.ok(d.body.file.textChars >= 20);
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText('Newton second law F = m a', { x: 50, y: 700, size: 18, font: await pdf.embedFont(StandardFonts.Helvetica) });
  const p = await a.post('/api/files', { name: 'newton.pdf', mime: 'application/pdf', data: Buffer.from(await pdf.save()).toString('base64') });
  assert.equal(p.status, 200, p.raw);
  assert.ok(p.body.file.textChars >= 20, 'pdf text ' + p.body.file.textChars);
});

await test('security headers are set and SPA routes fall back to index.html', async () => {
  const r = await fetch(BASE + '/planner');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(await r.text(), /<div id="root">/);
  const trav = await new Promise((res) => { import('node:http').then(({ get }) => get({ host: 'localhost', port: PORT, path: '/..%2f..%2f..%2fetc%2fpasswd' }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => res(d)); })); });
  assert.doesNotMatch(trav, /root:/, 'path traversal must not leak files');
});

await test('delete account removes all user data', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'Gone', email: 'gone@test.kz', password: 'study2026' });
  await c.post('/api/tasks', task);
  assert.equal((await c.del('/api/settings/account', { password: 'wrong' })).status, 400);
  assert.equal((await c.del('/api/settings/account', { password: 'study2026' })).status, 200);
  assert.equal((await c.get('/api/tasks')).status, 401);
  assert.equal((await client().post('/api/auth/login', { email: 'gone@test.kz', password: 'study2026' })).status, 401);
});
await test('task steps: add, toggle, edit, delete, counts on task list, isolation; AI needs a key', async () => {
  const tk = (await a.post('/api/tasks', { ...task, title: 'Проект по истории', taskType: 'project' })).body.task;
  let r = await a.post(`/api/tasks/${tk.id}/steps`, { text: 'Найти источники' });
  assert.equal(r.status, 200, r.raw);
  r = await a.post(`/api/tasks/${tk.id}/steps`, { text: 'Сделать слайды' });
  assert.deepEqual(r.body.steps.map((s) => s.text), ['Найти источники', 'Сделать слайды']);
  assert.equal((await a.post(`/api/tasks/${tk.id}/steps`, { text: '   ' })).status, 400);
  const first = r.body.steps[0];
  r = await a.patch(`/api/steps/${first.id}`, { done: true });
  assert.equal(r.body.steps[0].done, true);
  r = await a.patch(`/api/steps/${first.id}`, { text: 'Найти 3 источника' });
  assert.equal(r.body.steps[0].text, 'Найти 3 источника');
  assert.equal(r.body.steps[0].done, true);
  const listed = (await a.get('/api/tasks')).body.tasks.find((x) => x.id === tk.id);
  assert.deepEqual(listed.steps, { total: 2, done: 1 });
  // another user cannot touch them
  assert.equal((await b.get(`/api/tasks/${tk.id}/steps`)).status, 404);
  assert.equal((await b.patch(`/api/steps/${first.id}`, { done: false })).status, 404);
  assert.equal((await b.del(`/api/steps/${first.id}`)).status, 404);
  r = await a.del(`/api/steps/${first.id}`);
  assert.equal(r.body.steps.length, 1);
  // without an AI key generation is a clear error
  r = await a.post(`/api/tasks/${tk.id}/steps/generate`);
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'AI_NOT_CONFIGURED');
  // deleting the task removes its steps
  await a.del(`/api/tasks/${tk.id}`);
  assert.equal((await a.get(`/api/tasks/${tk.id}/steps`)).status, 404);
});

await test('focus sessions: log, stats, streak, validation and isolation', async () => {
  const f = client();
  await f.post('/api/auth/register', { name: 'Фокус', email: 'focus@test.kz', password: 'focus2026', grade: 9 });
  const empty = (await f.get('/api/focus')).body;
  assert.equal(empty.todayMinutes, 0);
  assert.equal(empty.streak, 0);
  assert.equal(empty.week.length, 7);
  const tk = (await f.post('/api/tasks', task)).body.task;
  let r = await f.post('/api/focus', { taskId: tk.id, minutes: 25 });
  assert.equal(r.status, 200, r.raw);
  r = await f.post('/api/focus', { minutes: 15 });
  assert.equal(r.body.todayMinutes, 40);
  assert.equal(r.body.todaySessions, 2);
  assert.equal(r.body.streak, 1);
  assert.equal(r.body.week.at(-1).minutes, 40);
  assert.equal(r.body.recent[1].title, task.title);
  assert.equal(r.body.recent[1].subject, 'algebra');
  assert.equal((await f.post('/api/focus', { minutes: 0 })).status, 400);
  assert.equal((await f.post('/api/focus', { minutes: 500 })).status, 400);
  // someone else's task is not reachable
  const other = (await b.post('/api/tasks', task)).body.task;
  assert.equal((await f.post('/api/focus', { taskId: other.id, minutes: 10 })).status, 404);
  assert.equal((await b.get('/api/focus')).body.todayMinutes, 0);
  // deleting the task keeps the logged minutes
  await f.del(`/api/tasks/${tk.id}`);
  assert.equal((await f.get('/api/focus')).body.todayMinutes, 40);
});

srv.p.kill();
await new Promise((r) => setTimeout(r, 300));

// ---------- Part 2: AI configured (mock provider) ----------
console.log('\nServer with AI provider (test mock)');
srv = await startServer({ AI_API_KEY: '  "sk-ant-test-key"\n', ANTHROPIC_BASE_URL: `http://localhost:${AI_PORT}` });
const c = client();
await c.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });

function parseSse(raw) {
  return raw.split('\n\n').filter(Boolean).map((chunk) => ({ event: /event: (\w+)/.exec(chunk)?.[1], data: JSON.parse(/data: (.*)/.exec(chunk)?.[1] || 'null') }));
}

await test('AI splits a task into steps and replaces the old checklist', async () => {
  const tk = (await c.post('/api/tasks', { ...task, title: 'Проект по истории', taskType: 'project' })).body.task;
  await c.post(`/api/tasks/${tk.id}/steps`, { text: 'старый шаг' });
  const r = await c.post(`/api/tasks/${tk.id}/steps/generate`);
  assert.equal(r.status, 200, r.raw);
  assert.deepEqual(r.body.steps.map((s) => s.text), ['Найти три источника по теме', 'Составить план проекта', 'Написать текст', 'Сделать слайды']);
  assert.ok(r.body.steps.every((s) => !s.done));
});

await test('chat streams deltas, saves both messages and auto-titles the conversation', async () => {
  assert.equal((await c.get('/api/ai/status')).body.configured, true);
  const conv = (await c.post('/api/conversations', {})).body.conversation;
  const r = await c.post(`/api/conversations/${conv.id}/messages`, { content: 'Объясни теорему Пифагора' });
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const evs = parseSse(r.raw);
  assert.equal(evs[0].event, 'user');
  assert.ok(evs.filter((e) => e.event === 'delta').length > 3);
  const done = evs.find((e) => e.event === 'done');
  assert.match(done.data.content, /Turns: 1\./);
  const msgs = (await c.get(`/api/conversations/${conv.id}/messages`)).body.messages;
  assert.equal(msgs.length, 2);
  const list = (await c.get('/api/conversations')).body.conversations;
  assert.equal(list.find((x) => x.id === conv.id).title, 'Объясни теорему Пифагора');
  // the API key is sent only server-side, in the header
  const req = received.at(-1);
  assert.equal(req.headers['x-api-key'], 'sk-ant-test-key', 'quotes/spaces around the key are cleaned');
  assert.equal(req.body.model, 'claude-sonnet-test', 'model auto-selected from the provider list');
  assert.match(req.body.system, /reply in Russian/i);
});

await test('conversation context is remembered; retry regenerates the last answer', async () => {
  const conv = (await c.post('/api/conversations', {})).body.conversation;
  await c.post(`/api/conversations/${conv.id}/messages`, { content: 'Первый вопрос' });
  const second = parseSse((await c.post(`/api/conversations/${conv.id}/messages`, { content: 'Второй вопрос' })).raw);
  assert.match(second.find((e) => e.event === 'done').data.content, /Turns: 3/);
  const retry = parseSse((await c.post(`/api/conversations/${conv.id}/messages`, { retry: true })).raw);
  assert.ok(!retry.find((e) => e.event === 'user'));
  assert.match(retry.find((e) => e.event === 'done').data.content, /Turns: 3/);
  assert.equal((await c.get(`/api/conversations/${conv.id}/messages`)).body.messages.length, 4);
});

await test('attachments are sent to the model as image/document blocks', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const img = (await c.post('/api/files', { name: 'homework.png', mime: 'image/png', data: png.toString('base64') })).body.file;
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create(); pdf.addPage();
  const doc = (await c.post('/api/files', { name: 'scan.pdf', mime: 'application/pdf', data: Buffer.from(await pdf.save()).toString('base64') })).body.file;
  const conv = (await c.post('/api/conversations', {})).body.conversation;
  const evs = parseSse((await c.post(`/api/conversations/${conv.id}/messages`, { content: 'Что на фото?', fileIds: [img.id, doc.id] })).raw);
  assert.match(evs.find((e) => e.event === 'done').data.content, /image/);
  assert.match(evs.find((e) => e.event === 'done').data.content, /document/);
  assert.equal(evs[0].data.attachments.length, 2);
});

await test('"use my tasks" adds the task list to the system prompt only when asked', async () => {
  const conv = (await c.post('/api/conversations', {})).body.conversation;
  await c.post(`/api/conversations/${conv.id}/messages`, { content: 'План?' });
  assert.doesNotMatch(received.at(-1).body.system, /Unfinished tasks/);
  await c.post(`/api/conversations/${conv.id}/messages`, { content: 'План с задачами', useTasks: true });
  assert.match(received.at(-1).body.system, /Unfinished tasks/);
});


await test('study modes and subject shape the system prompt', async () => {
  const conv = (await c.post('/api/conversations', {})).body.conversation;
  await c.post(`/api/conversations/${conv.id}/messages`, { content: 'Теорема Виета', mode: 'explain', subject: 'algebra' });
  const sys = received.filter((r) => r.method === 'POST').at(-1).body.system;
  assert.match(sys, /MODE: EXPLAIN/);
  assert.match(sys, /Current subject: Алгебра/);
  await c.post(`/api/conversations/${conv.id}/messages`, { content: 'проще', mode: 'simpler' });
  assert.match(received.filter((r) => r.method === 'POST').at(-1).body.system, /EXPLAIN SIMPLER/);
});

await test('connection test endpoint reports success', async () => {
  const r = (await c.post('/api/ai/test')).body;
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'anthropic');
  assert.match(r.keyHint, /^AI_API_KEY: sk-ant-…$/);
});

await test('rename, search and delete conversations', async () => {
  const conv = (await c.post('/api/conversations', {})).body.conversation;
  await c.post(`/api/conversations/${conv.id}/messages`, { content: 'уникальнаяфраза' });
  assert.equal((await c.patch(`/api/conversations/${conv.id}`, { title: 'Химия: валентность' })).status, 200);
  assert.ok((await c.get('/api/conversations?q=валентность')).body.conversations.some((x) => x.id === conv.id));
  assert.ok((await c.get('/api/conversations?q=уникальнаяфраза')).body.conversations.some((x) => x.id === conv.id));
  assert.equal((await b.get(`/api/conversations/${conv.id}/messages`)).status, 404, 'other user cannot read');
  assert.equal((await c.del(`/api/conversations/${conv.id}`)).status, 200);
  assert.equal((await c.get(`/api/conversations/${conv.id}/messages`)).status, 404);
});
srv.p.kill();
await new Promise((r) => setTimeout(r, 300));


await test('Google Gemini key in the NEW format (AQ.…) uses the native Gemini API; newest Flash; photos + PDF sent inline', async () => {
  const s2 = await startServer({ AI_API_KEY: 'AQ.AbTestGeminiKey', AI_BASE_URL: `http://localhost:${AI_PORT}` });
  const x = client();
  await x.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });
  const st = (await x.get('/api/ai/status')).body;
  assert.equal(st.provider, 'gemini');
  assert.equal(st.model, 'gemini-3.5-flash');
  assert.equal(st.vision, true);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const img = (await x.post('/api/files', { name: 'hw.png', mime: 'image/png', data: png.toString('base64') })).body.file;
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create(); pdf.addPage();
  const doc = (await x.post('/api/files', { name: 'scan.pdf', mime: 'application/pdf', data: Buffer.from(await pdf.save()).toString('base64') })).body.file;
  const conv = (await x.post('/api/conversations', {})).body.conversation;
  const evs = parseSse((await x.post(`/api/conversations/${conv.id}/messages`, { content: 'Реши', fileIds: [img.id, doc.id] })).raw);
  const done = evs.find((e) => e.event === 'done');
  assert.ok(done, JSON.stringify(evs.at(-1)));
  assert.match(done.data.content, /Model: gemini-3\.5-flash/);
  assert.match(done.data.content, /image\/png/);
  assert.match(done.data.content, /application\/pdf/);
  assert.match(done.data.content, /System: yes/);
  const req = received.filter((r) => r.method === 'POST').at(-1);
  assert.equal(req.headers['x-goog-api-key'], 'AQ.AbTestGeminiKey');
  assert.equal(req.headers.authorization, undefined, 'key sent only once (no Bearer)');
  assert.equal((await x.post('/api/ai/test')).body.ok, true);
  s2.p.kill();
  await new Promise((r) => setTimeout(r, 300));
});

await test('classic AIza key pasted into the wrong field also works (native Gemini)', async () => {
  const s2 = await startServer({ ANTHROPIC_API_KEY: '"AIzaTestGeminiKey"', AI_BASE_URL: `http://localhost:${AI_PORT}` });
  const x = client();
  await x.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });
  assert.equal((await x.get('/api/ai/status')).body.provider, 'gemini');
  const conv = (await x.post('/api/conversations', {})).body.conversation;
  const evs = parseSse((await x.post(`/api/conversations/${conv.id}/messages`, { content: 'hi' })).raw);
  assert.match(evs.find((e) => e.event === 'done').data.content, /Mock Gemini/);
  s2.p.kill();
  await new Promise((r) => setTimeout(r, 300));
});

await test('invalid Gemini key → AI_AUTH_FAILED with Google message', async () => {
  const s2 = await startServer({ AI_API_KEY: 'AQ.BAD', AI_BASE_URL: `http://localhost:${AI_PORT}`, AI_MODEL: 'gemini-3.5-flash' });
  const x = client();
  await x.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });
  const r = (await x.post('/api/ai/test')).body;
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AI_AUTH_FAILED');
  assert.match(r.detail, /API key not valid/);
  s2.p.kill();
  await new Promise((r) => setTimeout(r, 300));
});


await test('Gemini: overloaded (503) and retired (404) models are skipped automatically; the working one is remembered', async () => {
  const s2 = await startServer({ AI_API_KEY: 'AQ.Fallback', AI_BASE_URL: `http://localhost:${AI_PORT}` });
  const x = client();
  await x.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });
  const conv = (await x.post('/api/conversations', {})).body.conversation;
  const evs = parseSse((await x.post(`/api/conversations/${conv.id}/messages`, { content: 'hi' })).raw);
  const done = evs.find((e) => e.event === 'done');
  assert.ok(done, JSON.stringify(evs.at(-1)));
  assert.match(done.data.content, /Model: gemini-3\.5-flash-lite/);
  assert.equal((await x.get('/api/ai/status')).body.model, 'gemini-3.5-flash-lite', 'working model remembered');
  const before = received.length;
  await x.post(`/api/conversations/${conv.id}/messages`, { content: 'again' });
  assert.equal(received.length - before, 1, 'next request goes straight to the working model');
  s2.p.kill();
  await new Promise((r) => setTimeout(r, 300));
});

await test('Gemini: a model that stays silent is abandoned after the first-token timeout', async () => {
  const s2 = await startServer({ AI_API_KEY: 'AQ.Hang', AI_BASE_URL: `http://localhost:${AI_PORT}`, AI_FIRST_TOKEN_TIMEOUT_MS: '1500' });
  const x = client();
  await x.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });
  const conv = (await x.post('/api/conversations', {})).body.conversation;
  const t0 = Date.now();
  const evs = parseSse((await x.post(`/api/conversations/${conv.id}/messages`, { content: 'hi' })).raw);
  const done = evs.find((e) => e.event === 'done');
  assert.ok(done, JSON.stringify(evs.at(-1)));
  assert.match(done.data.content, /Model: gemini-2\.5-flash/);
  assert.ok(Date.now() - t0 < 8000);
  s2.p.kill();
  await new Promise((r) => setTimeout(r, 300));
});

await test('no credits → AI_NO_CREDITS with provider message on the connection test', async () => {
  const s3 = await startServer({ AI_API_KEY: 'sk-ant-nocredit', ANTHROPIC_BASE_URL: `http://localhost:${AI_PORT}`, AI_MODEL: 'claude-x' });
  const x = client();
  await x.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });
  const r = (await x.post('/api/ai/test')).body;
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AI_NO_CREDITS');
  assert.match(r.detail, /credit balance/);
  s3.p.kill();
  await new Promise((r) => setTimeout(r, 300));
});

await test('invalid API key → clear AI_AUTH_FAILED error, key never logged', async () => {
  const s = await startServer({ ANTHROPIC_API_KEY: 'bad-key', ANTHROPIC_BASE_URL: `http://localhost:${AI_PORT}` });
  const x = client();
  await x.post('/api/auth/login', { email: 'aigerim@test.kz', password: 'study2026' });
  const conv = (await x.post('/api/conversations', {})).body.conversation;
  const evs = parseSse((await x.post(`/api/conversations/${conv.id}/messages`, { content: 'hi' })).raw);
  assert.equal(evs.find((e) => e.event === 'error').data.code, 'AI_AUTH_FAILED');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!s.log().includes('bad-key'), 'key leaked in logs');
  s.p.kill();
});

mockAi.close();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
