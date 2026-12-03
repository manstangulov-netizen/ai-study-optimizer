import { studyMinutesUntil, type Availability } from './availability.ts';
import { diffMinutes } from './util.ts';

/**
 * Transparent scoring (0–100). Every factor is returned so the UI can show exactly why.
 *  - Deadline proximity : 0–40
 *  - Workload risk      : 0–20  (minutes still needed vs. study time left before the deadline)
 *  - Difficulty         : 4 / 10 / 16
 *  - Task type          : exam 16, test 13, project 10, homework 6, revision 5, other 3
 *  - Your importance    : low 0, medium 4, high 8
 * Level: score ≥ 55 → high, ≥ 32 → medium, else low. A manual override always wins.
 */
export interface Factor { key: string; points: number; params?: Record<string, string | number> }
export interface PriorityResult {
  taskId: number;
  score: number;
  level: 'high' | 'medium' | 'low';
  autoLevel: 'high' | 'medium' | 'low';
  manual: boolean;
  factors: Factor[];
  reasons: Factor[]; // top factors, human-explained in the client
  nextAction: string;
  hoursLeft: number;
  remainingMinutes: number;
  availableMinutes: number;
  atRisk: boolean;
}

const TYPE_POINTS: Record<string, number> = { exam: 16, test: 13, project: 10, homework: 6, revision: 5, other: 3 };
const DIFF_POINTS: Record<string, number> = { easy: 4, medium: 10, hard: 16 };
const IMPORTANCE_POINTS: Record<string, number> = { low: 0, medium: 4, high: 8 };

export function scoreTask(task: any, now: string, avail: Availability, doneMinutes = 0): PriorityResult {
  const minutesLeft = diffMinutes(now, task.deadline);
  const hoursLeft = minutesLeft / 60;
  const remaining = Math.max(0, task.duration_minutes - doneMinutes);
  const available = studyMinutesUntil(avail, now, task.deadline);

  let deadlinePts: number;
  if (minutesLeft <= 0) deadlinePts = 40;
  else if (hoursLeft <= 24) deadlinePts = 36;
  else if (hoursLeft <= 48) deadlinePts = 30;
  else if (hoursLeft <= 72) deadlinePts = 24;
  else if (hoursLeft <= 24 * 7) deadlinePts = 14;
  else if (hoursLeft <= 24 * 14) deadlinePts = 7;
  else deadlinePts = 2;

  const ratio = remaining === 0 ? 0 : available <= 0 ? 2 : remaining / available;
  const riskPts = Math.min(20, Math.round(ratio * 40));
  const diffPts = DIFF_POINTS[task.difficulty] ?? 8;
  const typePts = TYPE_POINTS[task.task_type] ?? 3;
  const impPts = IMPORTANCE_POINTS[task.priority] ?? 4;

  const factors: Factor[] = [
    { key: minutesLeft <= 0 ? 'overdue' : 'deadline', points: deadlinePts, params: { hours: Math.max(0, Math.round(hoursLeft)) } },
    { key: 'workload', points: riskPts, params: { remaining, available } },
    { key: 'difficulty_' + task.difficulty, points: diffPts },
    { key: 'type_' + task.task_type, points: typePts },
    { key: 'importance_' + task.priority, points: impPts },
  ];
  const score = Math.min(100, deadlinePts + riskPts + diffPts + typePts + impPts);
  const autoLevel = score >= 55 ? 'high' : score >= 32 ? 'medium' : 'low';
  const manual = !!task.smart_override;
  const level = (task.smart_override as PriorityResult['level']) || autoLevel;
  const atRisk = minutesLeft > 0 && ratio > 0.8;

  let nextAction: string;
  if (minutesLeft <= 0) nextAction = 'overdue';
  else if (atRisk) nextAction = 'at_risk';
  else if ((task.task_type === 'exam' || task.task_type === 'test') && hoursLeft <= 72) nextAction = 'review_today';
  else if (remaining >= 120) nextAction = 'split';
  else if (task.difficulty === 'hard') nextAction = 'start_hard';
  else if (hoursLeft <= 48) nextAction = 'finish_soon';
  else nextAction = 'schedule';

  const reasons = [...factors].filter((f) => f.points > 0).sort((a, b) => b.points - a.points).slice(0, 3);
  if (atRisk && !reasons.find((r) => r.key === 'workload')) reasons.push(factors[1]);

  return {
    taskId: task.id, score, level, autoLevel, manual, factors, reasons, nextAction,
    hoursLeft: Math.round(hoursLeft * 10) / 10, remainingMinutes: remaining, availableMinutes: available, atRisk,
  };
}
