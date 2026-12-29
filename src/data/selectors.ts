// Pure derived-data functions. Every number shown in the UI comes from here,
// computed from the real stored data — nothing is fabricated.

import { addDays, diffDays, lastNDays, toKey, todayKey, fromKey, formatKey } from '../lib/date';
import { pct } from '../lib/id';
import type { AppData, DateKey, FocusSession, Goal, PerformanceSnapshot, Priority, Project, RecurringTask, WeekDay, OccurrenceStatus, Task } from './types';

// Re-export PerformanceSnapshot for external use
export type { PerformanceSnapshot };

export const PRIORITY_WEIGHT: Record<Priority, number> = { high: 3, medium: 2, low: 1 };

export const isDone = (t: Task) => t.status === 'done';
export const isOverdue = (t: Task, today = todayKey()) => !isDone(t) && !!t.dueDate && t.dueDate < today;

export interface ProjectProgress {
  total: number;
  done: number;
  inProgress: number;
  overdue: number;
  /** null when the project has no tasks — we never invent a percentage. */
  percent: number | null;
}

export function projectProgress(projectId: string, tasks: Task[], today = todayKey()): ProjectProgress {
  const own = tasks.filter((t) => t.projectId === projectId);
  const done = own.filter(isDone).length;
  return {
    total: own.length,
    done,
    inProgress: own.filter((t) => t.status === 'in_progress').length,
    overdue: own.filter((t) => isOverdue(t, today)).length,
    percent: own.length ? pct(done, own.length) : null,
  };
}

export function taskSummary(tasks: Task[], today = todayKey()) {
  const done = tasks.filter(isDone);
  const open = tasks.filter((t) => !isDone(t));
  return {
    total: tasks.length,
    done: done.length,
    open: open.length,
    inProgress: tasks.filter((t) => t.status === 'in_progress').length,
    overdue: open.filter((t) => isOverdue(t, today)).length,
    dueToday: tasks.filter((t) => t.dueDate === today),
    dueTodayOpen: open.filter((t) => t.dueDate === today).length,
    completedToday: done.filter((t) => t.completedAt && toKey(t.completedAt) === today).length,
    completionRate: tasks.length ? pct(done.length, tasks.length) : null,
  };
}

export interface DayValue {
  key: DateKey;
  value: number;
}

export function completedPerDay(tasks: Task[], days: number, end = todayKey()): DayValue[] {
  const keys = lastNDays(days, end);
  const counts = new Map(keys.map((k) => [k, 0]));
  for (const t of tasks) {
    if (!isDone(t) || !t.completedAt) continue;
    const k = toKey(t.completedAt);
    if (counts.has(k)) counts.set(k, counts.get(k)! + 1);
  }
  return keys.map((key) => ({ key, value: counts.get(key)! }));
}

/** Focus minutes per day (focus-mode sessions only). */
export function focusPerDay(sessions: FocusSession[], days: number, end = todayKey()): DayValue[] {
  const keys = lastNDays(days, end);
  const mins = new Map(keys.map((k) => [k, 0]));
  for (const s of sessions) {
    if (s.mode !== 'focus') continue;
    const k = toKey(s.completedAt);
    if (mins.has(k)) mins.set(k, mins.get(k)! + s.durationMs / 60_000);
  }
  return keys.map((key) => ({ key, value: Math.round(mins.get(key)!) }));
}

export function focusSummary(sessions: FocusSession[], today = todayKey()) {
  const focus = sessions.filter((s) => s.mode === 'focus');
  const todays = focus.filter((s) => toKey(s.completedAt) === today);
  // Streak: consecutive days (ending today or yesterday) with ≥1 focus session.
  const daysWith = new Set(focus.map((s) => toKey(s.completedAt)));
  let streak = 0;
  let cursor = daysWith.has(today) ? today : addDays(today, -1);
  while (daysWith.has(cursor)) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  return {
    totalSessions: focus.length,
    totalMs: focus.reduce((a, s) => a + s.durationMs, 0),
    todaySessions: todays.length,
    todayMs: todays.reduce((a, s) => a + s.durationMs, 0),
    streak,
  };
}

export function priorityDistribution(tasks: Task[]) {
  const out: Record<Priority, { open: number; done: number }> = {
    high: { open: 0, done: 0 },
    medium: { open: 0, done: 0 },
    low: { open: 0, done: 0 },
  };
  for (const t of tasks) out[t.priority][isDone(t) ? 'done' : 'open']++;
  return out;
}

export function goalPercent(g: Goal): number {
  if (g.target <= 0) return 0;
  return Math.min(100, Math.round((g.current / g.target) * 100));
}

export type GoalStatus = 'completed' | 'not_started' | 'on_track' | 'at_risk' | 'behind' | 'overdue' | 'in_progress';

/**
 * Status compares actual progress with the linear pace expected between the
 * goal's creation date and its target date.
 */
export function goalStatus(g: Goal, today = todayKey()): GoalStatus {
  const p = g.current / g.target;
  if (p >= 1) return 'completed';
  if (g.targetDate && g.targetDate < today) return 'overdue';
  if (g.current <= 0) return 'not_started';
  if (!g.targetDate) return 'in_progress';
  const start = toKey(g.createdAt);
  const span = Math.max(1, diffDays(start, g.targetDate));
  const elapsed = Math.min(span, Math.max(0, diffDays(start, today)));
  const expected = elapsed / span;
  if (p >= expected - 0.05) return 'on_track';
  if (p >= expected - 0.2) return 'at_risk';
  return 'behind';
}

export interface Deadline {
  kind: 'task' | 'project' | 'goal';
  id: string;
  title: string;
  date: DateKey;
  days: number;
  meta?: string;
}

export function upcomingDeadlines(data: AppData, today = todayKey(), horizon = 14): Deadline[] {
  const out: Deadline[] = [];
  const limit = addDays(today, horizon);
  for (const t of data.tasks) {
    if (isDone(t) || !t.dueDate || t.dueDate > limit) continue;
    out.push({ kind: 'task', id: t.id, title: t.title, date: t.dueDate, days: diffDays(today, t.dueDate), meta: t.priority });
  }
  for (const p of data.projects) {
    if (p.archived || p.status === 'completed' || !p.deadline || p.deadline > limit) continue;
    out.push({ kind: 'project', id: p.id, title: p.name, date: p.deadline, days: diffDays(today, p.deadline) });
  }
  for (const g of data.goals) {
    if (g.current >= g.target || !g.targetDate || g.targetDate > limit) continue;
    out.push({ kind: 'goal', id: g.id, title: g.title, date: g.targetDate, days: diffDays(today, g.targetDate) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

export const activeProjects = (projects: Project[]) =>
  projects.filter((p) => !p.archived && p.status !== 'completed');

/** Daily activity matrix for a heatmap: completed tasks + focus sessions per day. */
export function activityHeat(data: AppData, weeks: number, end = todayKey()): DayValue[] {
  const days = weeks * 7;
  const tasks = completedPerDay(data.tasks, days, end);
  const focusCounts = new Map<string, number>();
  for (const s of data.focusSessions) {
    if (s.mode !== 'focus') continue;
    const k = toKey(s.completedAt);
    focusCounts.set(k, (focusCounts.get(k) ?? 0) + 1);
  }
  return tasks.map((d) => ({ key: d.key, value: d.value + (focusCounts.get(d.key) ?? 0) }));
}

/** First day with any recorded activity — used to decide whether charts have enough history. */
export function hasHistory(data: AppData): boolean {
  return data.tasks.some((t) => t.completedAt) || data.focusSessions.length > 0;
}

export const sortByPriorityThenDue = (a: Task, b: Task) =>
  PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority] ||
  (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
  a.createdAt - b.createdAt;

// ───────────────────────── Recurring Tasks ─────────────────────────

/** Check if a date matches a recurrence rule. */
export function dateMatchesRecurrence(date: DateKey, rt: RecurringTask): boolean {
  const d = fromKey(date);
  const dow = d.getDay(); // 0 = Sunday
  if (date < rt.startDate) return false;
  if (rt.endDate && date > rt.endDate) return false;

  switch (rt.freq) {
    case 'daily':
      return true;
    case 'weekdays':
      return dow >= 1 && dow <= 5;
    case 'weekly':
      return rt.weekDays.includes(dow as WeekDay);
    case 'monthly':
      return d.getDate() === rt.monthDay;
    case 'custom':
      return rt.weekDays.includes(dow as WeekDay);
    default:
      return false;
  }
}

/** Get all scheduled occurrence dates for a recurring task within a range. */
export function getScheduledOccurrences(rt: RecurringTask, start: DateKey, end: DateKey): DateKey[] {
  const out: DateKey[] = [];
  const current = start < rt.startDate ? rt.startDate : start;
  const limit = rt.endDate && rt.endDate < end ? rt.endDate : end;
  let cursor = current;
  while (cursor <= limit) {
    if (dateMatchesRecurrence(cursor, rt)) out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

/** Get the next scheduled occurrence date after (or on) a given date. */
export function getNextOccurrence(rt: RecurringTask, from: DateKey): DateKey | null {
  const limit = rt.endDate ?? addDays(from, 365);
  let cursor = from;
  while (cursor <= limit) {
    if (dateMatchesRecurrence(cursor, rt)) return cursor;
    cursor = addDays(cursor, 1);
  }
  return null;
}

/** Get the previous scheduled occurrence date before (or on) a given date. */
export function getPreviousOccurrence(rt: RecurringTask, from: DateKey): DateKey | null {
  let cursor = from;
  while (cursor >= rt.startDate) {
    if (dateMatchesRecurrence(cursor, rt)) return cursor;
    cursor = addDays(cursor, -1);
  }
  return null;
}

/** Get today's occurrence status for a recurring task. */
export function getTodaysOccurrence(rt: RecurringTask, today = todayKey()): { date: DateKey; status: OccurrenceStatus; completedAt?: number } | null {
  if (!dateMatchesRecurrence(today, rt)) return null;
  const status = rt.occurrences[today] ?? 'pending';
  return { date: today, status, completedAt: rt.completedAt[today] };
}

/** Get all occurrences with their status for a recurring task within a range. */
export function getOccurrencesInRange(rt: RecurringTask, start: DateKey, end: DateKey): Array<{ date: DateKey; status: OccurrenceStatus; completedAt?: number }> {
  const scheduled = getScheduledOccurrences(rt, start, end);
  return scheduled.map((date) => ({
    date,
    status: rt.occurrences[date] ?? 'pending',
    completedAt: rt.completedAt[date],
  }));
}

/** Calculate completion rate for a recurring task within a date range. */
export function getCompletionRate(rt: RecurringTask, start: DateKey, end: DateKey): number | null {
  const occurrences = getOccurrencesInRange(rt, start, end);
  if (occurrences.length === 0) return null;
  const today = todayKey();
  // Don't count today's pending as failed
  const eligible = occurrences.filter((o) => o.date < today || o.status !== 'pending');
  if (eligible.length === 0) return null;
  const completed = eligible.filter((o) => o.status === 'completed').length;
  return pct(completed, eligible.length);
}

/** Calculate current streak (consecutive completed occurrences ending at most recent elapsed occurrence). */
export function getCurrentStreak(rt: RecurringTask, today = todayKey()): number {
  const occurrences = getOccurrencesInRange(rt, rt.startDate, today);
  let streak = 0;
  for (let i = occurrences.length - 1; i >= 0; i--) {
    const o = occurrences[i];
    if (o.date > today) continue; // skip future occurrences
    if (o.date === today && o.status === 'pending') continue; // skip today's pending
    if (o.status === 'completed') {
      streak++;
    } else {
      // failed or pending on past date breaks streak
      break;
    }
  }
  return streak;
}

/** Calculate best streak (longest consecutive completed occurrences in history). */
export function getBestStreak(rt: RecurringTask): number {
  const occurrences = getOccurrencesInRange(rt, rt.startDate, todayKey());
  let best = 0;
  let current = 0;
  for (const o of occurrences) {
    if (o.status === 'completed') {
      current++;
      if (current > best) best = current;
    } else {
      current = 0;
    }
  }
  return best;
}

/** Get total completed count for a recurring task. */
export function getTotalCompleted(rt: RecurringTask): number {
  return Object.values(rt.occurrences).filter((s) => s === 'completed').length;
}

/** Get total failed count for a recurring task. */
export function getTotalFailed(rt: RecurringTask): number {
  return Object.values(rt.occurrences).filter((s) => s === 'failed').length;
}

/** Get trend: compares completion rate of last N days vs previous N days. */
export function getTrend(rt: RecurringTask, days = 30): { direction: 'improving' | 'declining' | 'stable'; change: number } {
  const today = todayKey();
  const recentStart = addDays(today, -days);
  const previousStart = addDays(recentStart, -days);
  const recentRate = getCompletionRate(rt, recentStart, today) ?? 0;
  const previousRate = getCompletionRate(rt, previousStart, addDays(recentStart, -1)) ?? 0;
  const change = recentRate - previousRate;
  if (change > 2) return { direction: 'improving', change };
  if (change < -2) return { direction: 'declining', change };
  return { direction: 'stable', change };
}

/** Get chart data for the last N days (completion rate per day). */
export function getConsistencyChartData(rt: RecurringTask, days = 30, today = todayKey()): Array<{ key: DateKey; label: string; value: number; title: string }> {
  const start = addDays(today, -days + 1);
  const data: Array<{ key: DateKey; label: string; value: number; title: string }> = [];
  let cursor = start;
  while (cursor <= today) {
    if (dateMatchesRecurrence(cursor, rt)) {
      const status = rt.occurrences[cursor];
      let value = 0;
      if (status === 'completed') value = 100;
      else if (status === 'failed') value = 0;
      else if (cursor < today) value = 0; // past pending = failed
      // future pending = null (not rendered)
      else value = -1; // indicates future/pending
      data.push({
        key: cursor,
        label: formatKey(cursor, { weekday: 'short', day: 'numeric' }),
        value: value >= 0 ? value : 0,
        title: `${formatKey(cursor, { weekday: 'long', month: 'short', day: 'numeric' })}: ${status}`,
      });
    }
    cursor = addDays(cursor, 1);
  }
  return data;
}

/** Check for failed occurrences that should be surfaced as alerts. */
export function getFailedAlerts(rt: RecurringTask, today = todayKey()): Array<{ title: string; date: DateKey; relative: string }> {
  const alerts: Array<{ title: string; date: DateKey; relative: string }> = [];
  const occurrences = getOccurrencesInRange(rt, rt.startDate, today);
  for (const o of occurrences) {
    if (o.status === 'failed' && o.date < today) {
      const diff = diffDays(o.date, today);
      let relative: string;
      if (diff === 1) relative = 'yesterday';
      else if (diff <= 7) relative = `${diff}d ago`;
      else relative = formatKey(o.date);
      alerts.push({ title: rt.title, date: o.date, relative });
    }
  }
  // Sort by date descending (most recent first)
  return alerts.sort((a, b) => b.date.localeCompare(a.date));
}

/** Mark past pending occurrences as failed (call on app open / focus). */
export function evaluatePastOccurrences(rt: RecurringTask, today = todayKey()): RecurringTask {
  const occurrences = getOccurrencesInRange(rt, rt.startDate, today);
  let changed = false;
  const nextOccurrences = { ...rt.occurrences };
  for (const o of occurrences) {
    if (o.date < today && o.status === 'pending') {
      nextOccurrences[o.date] = 'failed';
      changed = true;
    }
  }
  if (!changed) return rt;
  return { ...rt, occurrences: nextOccurrences, updatedAt: Date.now() };
}

// ───────────────────────── Historical Derivation Engine ─────────────────────────

export {
  deriveAllHistories,
  deriveTasksHistory,
  deriveProjectsHistory,
  deriveGoalsHistory,
  deriveOverallHistory,
  historyToChartData,
  type HistoricalPoint,
  type DailySeries,
  type DerivedHistory,
  type ChartDatum,
  type PeriodOption,
  type PerformancePeriod,
  PERIOD_OPTIONS,
  getPeriodDays,
} from './history';

export {
  deriveGoalProgressSeries,
  deriveGoalMiniSeries,
  buildGoalSegments,
  getTrendDirection,
  type TrendDirection,
  type GoalProgressPoint,
  type GoalProgressSegment,
  type GoalProgressSeries,
  type GoalMiniSeries,
  type DerivedGoalProgress,
} from './goalProgress';

// ───────────────────────── Performance Metrics ─────────────────────────

export interface TasksPerformance {
  score: number | null;
  completed: number;
  open: number;
  inProgress: number;
  total: number;
  newCompletionsInPeriod: number;
}

export interface ProjectsPerformance {
  score: number | null;
  eligibleCount: number;
  completedCount: number;
  totalTasks: number;
  completedTasks: number;
  avgProgress: number | null;
}

export interface GoalsPerformance {
  score: number | null;
  count: number;
  completedCount: number;
  avgProgress: number | null;
  currentValues: number;
  targetValues: number;
}

export interface OverallPerformance {
  score: number | null;
  dimensionsAvailable: number;
  tasksScore: number | null;
  projectsScore: number | null;
  goalsScore: number | null;
}

export interface PerformanceMetrics {
  tasks: TasksPerformance;
  projects: ProjectsPerformance;
  goals: GoalsPerformance;
  overall: OverallPerformance;
}

/** Calculate tasks completion rate: completedTasks / totalTasks * 100 */
export function calculateTasksPerformance(tasks: Task[]): TasksPerformance {
  const total = tasks.length;
  if (total === 0) {
    return { score: null, completed: 0, open: 0, inProgress: 0, total: 0, newCompletionsInPeriod: 0 };
  }
  const completed = tasks.filter(isDone).length;
  const open = tasks.filter((t) => !isDone(t)).length;
  const inProgress = tasks.filter((t) => t.status === 'in_progress').length;
  const score = Math.round((completed / total) * 100);
  return { score, completed, open, inProgress, total, newCompletionsInPeriod: 0 };
}

/** Calculate projects average progress: mean of projectProgress().percent for non-archived projects with tasks */
export function calculateProjectsPerformance(projects: Project[], tasks: Task[]): ProjectsPerformance {
  const eligible = projects.filter((p) => !p.archived && p.status !== 'completed');
  const withTasks = eligible.filter((p) => tasks.some((t) => t.projectId === p.id));
  if (withTasks.length === 0) {
    return { score: null, eligibleCount: 0, completedCount: 0, totalTasks: 0, completedTasks: 0, avgProgress: null };
  }
  let totalPercent = 0;
  let totalTasks = 0;
  let completedTasks = 0;
  for (const p of withTasks) {
    const prog = projectProgress(p.id, tasks);
    if (prog.percent !== null) totalPercent += prog.percent;
    totalTasks += prog.total;
    completedTasks += prog.done;
  }
  const avgProgress = Math.round(totalPercent / withTasks.length);
  const completedCount = withTasks.filter((p) => p.status === 'completed').length;
  return { score: avgProgress, eligibleCount: withTasks.length, completedCount, totalTasks, completedTasks, avgProgress };
}

/** Calculate goals average progress: mean of (current / target * 100) capped at 100% */
export function calculateGoalsPerformance(goals: Goal[]): GoalsPerformance {
  if (goals.length === 0) {
    return { score: null, count: 0, completedCount: 0, avgProgress: null, currentValues: 0, targetValues: 0 };
  }
  let totalPercent = 0;
  let completedCount = 0;
  let currentValues = 0;
  let targetValues = 0;
  for (const g of goals) {
    const pct = goalPercent(g);
    totalPercent += pct;
    currentValues += g.current;
    targetValues += g.target;
    if (g.current >= g.target) completedCount++;
  }
  const avgProgress = Math.round(totalPercent / goals.length);
  return { score: avgProgress, count: goals.length, completedCount, avgProgress, currentValues, targetValues };
}

/** Calculate overall performance: average of available dimension scores.
 * Returns null when fewer than 2 dimensions are available (per requirements). */
export function calculateOverallPerformance(metrics: { tasks: TasksPerformance; projects: ProjectsPerformance; goals: GoalsPerformance }): OverallPerformance {
  const scores: number[] = [];
  if (metrics.tasks.score !== null) scores.push(metrics.tasks.score);
  if (metrics.projects.score !== null) scores.push(metrics.projects.score);
  if (metrics.goals.score !== null) scores.push(metrics.goals.score);
  if (scores.length < 2) {
    return { score: null, dimensionsAvailable: scores.length, tasksScore: metrics.tasks.score, projectsScore: metrics.projects.score, goalsScore: metrics.goals.score };
  }
  const score = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  return { score, dimensionsAvailable: scores.length, tasksScore: metrics.tasks.score, projectsScore: metrics.projects.score, goalsScore: metrics.goals.score };
}

/** Get all performance metrics at once */
export function getPerformanceMetrics(data: { tasks: Task[]; projects: Project[]; goals: Goal[] }): PerformanceMetrics {
  const tasks = calculateTasksPerformance(data.tasks);
  const projects = calculateProjectsPerformance(data.projects, data.tasks);
  const goals = calculateGoalsPerformance(data.goals);
  const overall = calculateOverallPerformance({ tasks, projects, goals });
  return { tasks, projects, goals, overall };
}

/** Filter performance history by period */
export function filterHistoryByPeriod(history: PerformanceSnapshot[], period: '7D' | '30D' | '90D' | '1Y' | 'ALL', today = todayKey()): PerformanceSnapshot[] {
  if (period === 'ALL') return history;
  const days = period === '7D' ? 7 : period === '30D' ? 30 : period === '90D' ? 90 : 365;
  const start = addDays(today, -days + 1);
  return history.filter((h) => h.date >= start);
}

type ScoreKey = 'tasksScore' | 'projectsScore' | 'goalsScore' | 'overallScore';

/** Get chart data points for a specific score from history */
export function getChartData(history: PerformanceSnapshot[], scoreKey: ScoreKey, period: '7D' | '30D' | '90D' | '1Y' | 'ALL', today = todayKey()): Array<{ key: DateKey; label: string; value: number; title: string }> {
  const filtered = filterHistoryByPeriod(history, period, today);
  return filtered
    .filter((h) => h[scoreKey] !== null)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((h) => ({
      key: h.date,
      label: formatKey(h.date, { weekday: 'short', day: 'numeric' }),
      value: h[scoreKey] as number,
      title: `${formatKey(h.date, { weekday: 'long', month: 'short', day: 'numeric' })}: ${h[scoreKey]}%`,
    }));
}
