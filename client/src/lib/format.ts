import type { Lang, TFn } from '../i18n';

const locale = (l: Lang) => (l === 'ru' ? 'ru-RU' : 'en-GB');

/** Local wall-clock helpers. Dates are 'YYYY-MM-DD', date-times 'YYYY-MM-DDTHH:mm'. */
export function nowLocalStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const todayStr = () => nowLocalStr().slice(0, 10);
export function addDays(date: string, n: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const dow = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay();
export const diffDays = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10) + 'T00:00:00Z') - Date.parse(a.slice(0, 10) + 'T00:00:00Z')) / 86400000);
export const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const mondayOf = (date: string) => addDays(date, -((dow(date) + 6) % 7));

export function fmtDate(date: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) {
  return new Intl.DateTimeFormat(locale(lang), { ...opts, timeZone: 'UTC' }).format(new Date(date.slice(0, 10) + 'T00:00:00Z'));
}
export function fmtLongToday(lang: Lang) {
  const s = new Intl.DateTimeFormat(locale(lang), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Today, 18:00" / "Tomorrow, 09:00" / "14 Nov, 09:00" */
export function fmtDeadline(dt: string, lang: Lang, t: TFn) {
  const today = todayStr();
  const d = diffDays(today, dt);
  const time = dt.slice(11, 16);
  if (d === 0) return `${t('common.today')}, ${time}`;
  if (d === 1) return `${t('common.tomorrow')}, ${time}`;
  if (d === -1) return `${t('common.yesterday')}, ${time}`;
  const sameYear = dt.slice(0, 4) === today.slice(0, 4);
  return `${fmtDate(dt, lang, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`;
}

export function fmtDuration(min: number, t: TFn) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} ${t('common.minutes')}`;
  if (!m) return `${h} ${t('common.hours')}`;
  return `${h} ${t('common.hours')} ${m} ${t('common.minutes')}`;
}

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function greetingKey() {
  const h = new Date().getHours();
  if (h < 5) return 'header.greetingNight';
  if (h < 12) return 'header.greetingMorning';
  if (h < 18) return 'header.greetingDay';
  return 'header.greetingEvening';
}
