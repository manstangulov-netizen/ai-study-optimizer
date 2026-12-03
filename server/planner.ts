import { db, tx } from './db.ts';
import { availabilityFromUser, dayCapacity, freeIntervals, hasAnyStudyTime, studyMinutesUntil, subtract, type Availability } from './availability.ts';
import { scoreTask } from './priorities.ts';
import { addDays, diffDays, fromMin, nowLocal, toMin } from './util.ts';

export interface PlanWarning {
  key: 'not_enough_time' | 'overdue_task' | 'no_study_days' | 'no_window';
  taskId?: number;
  title?: string;
  subject?: string;
  deadline?: string;
  missingMinutes?: number;
}
export interface PlanSuggestion { key: string; params?: Record<string, string | number> }

const MIN_BLOCK = 15;
const roundUp15 = (m: number) => Math.ceil(m / 15) * 15;

function sessionTypeFor(taskType: string): string {
  switch (taskType) {
    case 'exam':
    case 'test': return 'exam_prep';
    case 'homework': return 'homework';
    case 'project': return 'project';
    case 'revision': return 'revision';
    default: return 'study';
  }
}

interface TaskState {
  t: any;
  remaining: number;
  deadlineDate: string;
  deadlineMin: number;
  overdue: boolean;
  score: number;
  allocatedToday: number;
  lastSessionIdx: number | null;
}

interface NewSession {
  task_id: number | null; date: string; start: number; end: number; kind: 'study' | 'break';
  session_type: string; subject: string | null; title: string | null;
}

export function generatePlan(userId: number) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
  const avail = availabilityFromUser(u);
  const now = nowLocal(u.timezone);
  const today = now.slice(0, 10);
  const nowMin = toMin(now.slice(11));
  const warnings: PlanWarning[] = [];
  const suggestions: PlanSuggestion[] = [];

  if (!hasAnyStudyTime(avail)) {
    return { created: 0, warnings: [{ key: 'no_study_days' } as PlanWarning], suggestions: [{ key: 'add_days' }] };
  }

  return tx(() => {
    // 1) Remove future auto-generated sessions that are not completed. Keep manual edits & completed ones.
    db.prepare(`DELETE FROM plan_sessions WHERE user_id = ? AND completed = 0 AND is_manual = 0
      AND (date > ? OR (date = ? AND start >= ?))`).run(userId, today, today, fromMin(nowMin));

    const kept = db.prepare(`SELECT * FROM plan_sessions WHERE user_id = ? AND date >= ? ORDER BY date, start`).all(userId, today) as any[];
    const doneRows = db.prepare(`SELECT task_id, SUM((CAST(substr(end,1,2) AS INTEGER)*60 + CAST(substr(end,4,2) AS INTEGER))
        - (CAST(substr(start,1,2) AS INTEGER)*60 + CAST(substr(start,4,2) AS INTEGER))) AS m
      FROM plan_sessions WHERE user_id = ? AND kind = 'study' AND task_id IS NOT NULL
        AND (completed = 1 OR (is_manual = 1 AND date >= ?)) GROUP BY task_id`).all(userId, today) as any[];
    const covered = new Map<number, number>(doneRows.map((r) => [r.task_id, r.m]));

    const tasks = db.prepare('SELECT * FROM tasks WHERE user_id = ? AND completed = 0').all(userId) as any[];
    const states: TaskState[] = [];
    for (const t of tasks) {
      const remaining = Math.max(0, t.duration_minutes - (covered.get(t.id) || 0));
      if (remaining <= 0) continue;
      const overdue = t.deadline <= now;
      states.push({
        t, remaining, overdue,
        deadlineDate: t.deadline.slice(0, 10),
        deadlineMin: toMin(t.deadline.slice(11)),
        score: scoreTask(t, now, avail, covered.get(t.id) || 0).score,
        allocatedToday: 0, lastSessionIdx: null,
      });
      if (overdue) warnings.push({ key: 'overdue_task', taskId: t.id, title: t.title, subject: t.subject, deadline: t.deadline });
    }

    const latest = states.reduce((m, s) => (s.deadlineDate > m ? s.deadlineDate : m), today);
    const horizonEnd = addDays(today, Math.min(27, Math.max(6, diffDays(today, latest))));
    const created: NewSession[] = [];

    for (let date = today; date <= horizonEnd; date = addDays(date, 1)) {
      let budget = dayCapacity(avail, date);
      if (budget <= 0) continue;

      // free intervals for this date
      // free windows of the day minus activities (with travel time), minus already kept sessions
      let free = freeIntervals(avail, date);
      if (date === today) free = subtract(free, [[0, roundUp15(nowMin)]]);
      for (const k of kept.filter((s) => s.date === date)) {
        const ks = toMin(k.start), ke = toMin(k.end);
        if (k.kind === 'study') budget -= ke - ks;
        free = subtract(free, [[ks, ke]]);
      }
      free = free.filter(([s, e]) => e - s >= MIN_BLOCK);

      states.forEach((s) => (s.allocatedToday = 0));
      let lastSubject: string | null = null;
      let lastEnd = -1;

      for (let guard = 0; guard < 40 && budget >= MIN_BLOCK && free.length; guard++) {
        const ranked = rank(states, date, now, avail);
        if (!ranked.length) break;

        // light variety: avoid the same subject twice in a row if a safe alternative exists
        let pick = ranked[0];
        if (pick.st.t.subject === lastSubject && pick.slack >= 60) {
          const alt = ranked.slice(1, 4).find((r) => r.st.t.subject !== lastSubject && r.slack >= 0);
          if (alt) pick = alt;
        }
        const st = pick.st;

        // find slot
        const maxEnd = st.deadlineDate === date ? st.deadlineMin : 24 * 60;
        let placed = false;
        for (let i = 0; i < free.length; i++) {
          let [s, e] = free[i];
          let withBreak = false;
          if (s === lastEnd && avail.breakMinutes > 0) { s += avail.breakMinutes; withBreak = true; }
          const end = Math.min(e, maxEnd);
          const room = end - s;
          let len = Math.min(avail.sessionMinutes, st.remaining, pick.cap - st.allocatedToday, budget, room);
          if (len < MIN_BLOCK && !(len >= 5 && len === st.remaining)) continue;
          len = len >= MIN_BLOCK && len < st.remaining ? Math.floor(len / 5) * 5 : len;
          if (withBreak) {
            created.push({ task_id: null, date, start: s - avail.breakMinutes, end: s, kind: 'break', session_type: 'break', subject: null, title: null });
          }
          created.push({ task_id: st.t.id, date, start: s, end: s + len, kind: 'study', session_type: sessionTypeFor(st.t.task_type), subject: st.t.subject, title: st.t.title });
          st.lastSessionIdx = created.length - 1;
          st.remaining -= len;
          st.allocatedToday += len;
          budget -= len;
          lastSubject = st.t.subject;
          lastEnd = s + len;
          free[i] = [s + len, e];
          if (free[i][1] - free[i][0] < MIN_BLOCK) free.splice(i, 1);
          placed = true;
          break;
        }
        if (!placed) {
          // this task cannot fit today; exclude it for the rest of the day
          st.allocatedToday = Number.MAX_SAFE_INTEGER;
        }
      }
      states.forEach((s) => { if (s.allocatedToday === Number.MAX_SAFE_INTEGER) s.allocatedToday = 0; });
    }

    // mark final review sessions for tests/exams
    for (const st of states) {
      if ((st.t.task_type === 'exam' || st.t.task_type === 'test') && st.lastSessionIdx !== null) {
        created[st.lastSessionIdx].session_type = 'final_review';
      }
    }

    // not enough time → explain and suggest
    let shortTotal = 0;
    for (const st of states) {
      if (st.remaining > 0) {
        shortTotal += st.remaining;
        warnings.push({ key: 'not_enough_time', taskId: st.t.id, title: st.t.title, subject: st.t.subject, deadline: st.t.deadline, missingMinutes: st.remaining });
      }
    }
    if (shortTotal > 0) {
      const onDays = Object.values(avail.week).filter((d) => d.on).length;
      suggestions.push({ key: 'increase_daily', params: { minutes: roundUp15(Math.ceil(shortTotal / Math.max(1, onDays))) } });
      if (onDays < 7) suggestions.push({ key: 'add_days' });
      suggestions.push({ key: 'widen_hours' });
      suggestions.push({ key: 'reduce_or_extend' });
    }

    const ins = db.prepare(`INSERT INTO plan_sessions (user_id, task_id, date, start, end, kind, session_type, subject, title)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const c of created) ins.run(userId, c.task_id, c.date, fromMin(c.start), fromMin(c.end), c.kind, c.session_type, c.subject, c.title);
    // drop trailing breaks that ended up without a following study block (safety)
    db.prepare(`UPDATE users SET plan_generated_at = ? WHERE id = ?`).run(new Date().toISOString(), userId);

    return { created: created.filter((c) => c.kind === 'study').length, warnings, suggestions };
  });
}

const firstFree = (a: Availability, date: string) => freeIntervals(a, date)[0]?.[0] ?? 24 * 60;

function rank(states: TaskState[], date: string, now: string, avail: Availability) {
  const out: { st: TaskState; slack: number; cap: number }[] = [];
  for (const st of states) {
    if (st.remaining <= 0) continue;
    if (!st.overdue && st.deadlineDate < date) continue;
    if (!st.overdue && st.deadlineDate === date && st.deadlineMin <= firstFree(avail, date)) continue;
    const from = date === now.slice(0, 10) ? now : `${date}T00:00`;
    const capLeft = st.overdue ? 0 : studyMinutesUntil(avail, from, st.t.deadline);
    // EDF reserve: time left before this deadline minus everything that is due no later than it
    const competing = states.reduce((a, o) => a + (o.remaining > 0 && (o.overdue || o.t.deadline <= st.t.deadline) ? o.remaining : 0), 0);
    const slack = st.overdue ? -9999 : capLeft - competing;
    const dayRemaining = st.remaining + st.allocatedToday; // what was left at the start of this day

    // spread work over the study days that remain before the deadline
    let studyDaysLeft = 0;
    if (!st.overdue) {
      for (let d = date; d <= st.deadlineDate; d = addDays(d, 1)) {
        if (dayCapacity(avail, d) <= 0) continue;
        if (d === st.deadlineDate && st.deadlineMin <= firstFree(avail, d)) continue;
        studyDaysLeft++;
      }
    }
    let cap: number;
    if (st.overdue || slack < 0 || studyDaysLeft <= 1) cap = dayRemaining;
    else {
      const even = roundUp15(Math.ceil(dayRemaining / studyDaysLeft));
      const spread = st.t.task_type === 'exam' || st.t.task_type === 'test' || st.t.task_type === 'project';
      // exams/tests/projects are spread across days; small homework can be finished in one go
      cap = spread ? Math.max(MIN_BLOCK * 2, even) : Math.max(even, Math.min(dayRemaining, avail.sessionMinutes * 2));
    }
    if (st.allocatedToday >= cap) continue;
    out.push({ st, slack, cap });
  }
  out.sort((a, b) => {
    const ua = a.slack < 60 ? 0 : 1, ub = b.slack < 60 ? 0 : 1; // tight tasks first
    if (ua !== ub) return ua - ub;
    if (ua === 0 && a.slack !== b.slack) return a.slack - b.slack;
    if (a.st.deadlineDate !== b.st.deadlineDate) return a.st.deadlineDate < b.st.deadlineDate ? -1 : 1;
    return b.st.score - a.st.score;
  });
  return out;
}

/** Throws a message key if [start,end) overlaps another session of the user on that date. */
export function findOverlap(userId: number, date: string, start: string, end: string, excludeId?: number) {
  return db.prepare(`SELECT id FROM plan_sessions WHERE user_id = ? AND date = ? AND id != ? AND start < ? AND end > ? LIMIT 1`)
    .get(userId, date, excludeId ?? -1, end, start) as { id: number } | undefined;
}
