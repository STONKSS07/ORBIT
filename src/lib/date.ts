import type { DateKey } from '../data/types';
import { t, formatDate } from './i18n';

const pad = (n: number) => String(n).padStart(2, '0');

/** Local-calendar `YYYY-MM-DD` for a Date or epoch ms. */
export function toKey(d: Date | number = new Date()): DateKey {
  const date = typeof d === 'number' ? new Date(d) : d;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const todayKey = () => toKey(new Date());

/** Parse a `YYYY-MM-DD` key as a local-midnight Date. */
export function fromKey(key: DateKey): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isValidKey(v: unknown): v is DateKey {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = fromKey(v);
  return toKey(d) === v;
}

export function addDays(key: DateKey, n: number): DateKey {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
}

/** Whole calendar days from a → b (positive when b is later). */
export function diffDays(a: DateKey, b: DateKey): number {
  const ms = fromKey(b).getTime() - fromKey(a).getTime();
  return Math.round(ms / 86_400_000);
}

/** The last `n` day keys ending today (oldest first). */
export function lastNDays(n: number, end: DateKey = todayKey()): DateKey[] {
  return Array.from({ length: n }, (_, i) => addDays(end, i - (n - 1)));
}

export function startOfWeekKey(key: DateKey): DateKey {
  const d = fromKey(key);
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  return addDays(key, -dow);
}

export function formatKey(key: DateKey, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
  return formatDate(fromKey(key), opts);
}

export function formatDateTime(ms: number) {
  return formatDate(ms, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatTime(ms: number) {
  return formatDate(ms, { hour: '2-digit', minute: '2-digit' });
}

export function weekdayShort(key: DateKey) {
  return formatDate(fromKey(key), { weekday: 'short' });
}

/** Human relative label for a due date: "Today", "Tomorrow", "3d overdue", "in 5d", "Mar 4". */
export function relativeDue(key: DateKey, today: DateKey = todayKey()): string {
  const d = diffDays(today, key);
  if (d === 0) return t('date.today');
  if (d === 1) return t('date.tomorrow');
  if (d === -1) return t('date.yesterday');
  if (d < 0) return t('date.daysOverdue', { d: -d });
  if (d <= 6) return t('date.inDays', { d });
  return formatKey(key);
}

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return t('date.justNow');
  const m = Math.round(s / 60);
  if (m < 60) return t('date.minutesAgo', { m });
  const h = Math.round(m / 60);
  if (h < 24) return t('date.hoursAgo', { h });
  const d = Math.round(h / 24);
  if (d < 7) return t('date.daysAgo', { d });
  return formatKey(toKey(ms));
}

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 5) return t('date.workingLate');
  if (h < 12) return t('date.goodMorning');
  if (h < 17) return t('date.goodAfternoon');
  if (h < 22) return t('date.goodEvening');
  return t('date.goodNight');
}

export function formatDuration(ms: number): string {
  const totalMin = Math.round(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return t('date.durationM', { m });
  return m === 0 ? t('date.durationH', { h }) : t('date.durationHM', { h, m });
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${pad(m)}:${pad(s)}`;
}

export const SNOOZE_DURATIONS = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
} as const;
