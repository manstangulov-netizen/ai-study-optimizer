export const SUBJECTS = [
  'algebra', 'geometry', 'physics', 'chemistry', 'english', 'biology', 'geography',
  'cs', 'kz_history', 'world_history', 'russian', 'russian_lit', 'kazakh', 'other',
] as const;
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export const PRIORITIES = ['low', 'medium', 'high'] as const;
export const TASK_TYPES = ['homework', 'test', 'exam', 'project', 'revision', 'other'] as const;

export const SUBJECT_NAMES: Record<string, { ru: string; en: string }> = {
  algebra: { ru: 'Алгебра', en: 'Algebra' },
  geometry: { ru: 'Геометрия', en: 'Geometry' },
  physics: { ru: 'Физика', en: 'Physics' },
  chemistry: { ru: 'Химия', en: 'Chemistry' },
  english: { ru: 'Английский язык', en: 'English Language' },
  biology: { ru: 'Биология', en: 'Biology' },
  geography: { ru: 'География', en: 'Geography' },
  cs: { ru: 'Информатика', en: 'Computer Science' },
  kz_history: { ru: 'История Казахстана', en: 'History of Kazakhstan' },
  world_history: { ru: 'Всемирная история', en: 'World History' },
  russian: { ru: 'Русский язык', en: 'Russian Language' },
  russian_lit: { ru: 'Русская литература', en: 'Russian Literature' },
  kazakh: { ru: 'Казахский язык и литература', en: 'Kazakh Language and Literature' },
  other: { ru: 'Другое', en: 'Other' },
};

/** All dates are stored as local wall-clock strings in the user's time zone:
 *  dates 'YYYY-MM-DD', date-times 'YYYY-MM-DDTHH:mm'. They compare lexicographically. */
export function nowLocal(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date());
    const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
  } catch {
    return new Date().toISOString().slice(0, 16);
  }
}
export const todayLocal = (tz: string) => nowLocal(tz).slice(0, 10);

export function isValidTz(tz: string) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

/** Pure calendar arithmetic on 'YYYY-MM-DD' (UTC-based, no DST issues). */
export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function dayOfWeek(date: string): number {
  return new Date(date + 'T00:00:00Z').getUTCDay(); // 0 = Sunday
}
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(b.slice(0, 10) + 'T00:00:00Z') - Date.parse(a.slice(0, 10) + 'T00:00:00Z')) / 86400000);
}
/** Minutes between two local date-times. */
export function diffMinutes(a: string, b: string): number {
  return Math.round((Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60000);
}
export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}
