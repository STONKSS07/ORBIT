// ─────────────────────────────────────────────────────────────────────────────
// ORBIT — Real Goal Progress Series
// Pure functions that read strictly from persisted Goal.log observations.
// Zero fabricated points, zero retroactive backfill, zero linear interpolation.
// ─────────────────────────────────────────────────────────────────────────────

import { addDays, diffDays, fromKey, toKey, todayKey } from '../lib/date';
import { getPeriodDays, type PerformancePeriod } from './history';
import type { DateKey, Goal, GoalGlobalSnapshot, GoalGlobalSnapshotReason } from './types';

export interface GoalWindowOverride {
  startMs: number;
  endMs: number;
}

export interface GoalSeriesOptions {
  windowOverride?: GoalWindowOverride;
  consolidateDaily?: boolean;
}

/**
 * Clamp horizontal drag offset (ms relative to the live window end).
 * Upper bound is strictly 0 (never allows navigating into future dates).
 */
export function clampPanOffsetMs(
  panOffsetMs: number,
  baseEndMs: number,
  windowDurationMs: number,
  earliestAt: number | null,
): number {
  if (earliestAt === null || !Number.isFinite(earliestAt)) return 0;
  const earliestViewEndMs = Math.min(baseEndMs, earliestAt + windowDurationMs * 0.85);
  const minPan = Math.min(0, earliestViewEndMs - baseEndMs);
  return Math.max(minPan, Math.min(0, panOffsetMs));
}

export interface GoalProgressPoint {
  goalId: string;
  goalTitle: string;
  unit: string;
  /** Exact epoch ms recorded when the progress update happened (final update of day when consolidated). */
  at: number;
  /** Local calendar date key YYYY-MM-DD. */
  date: DateKey;
  /** Actual numeric progress value recorded. */
  value: number;
  /** Target at observation time when persisted, otherwise goal's current target. */
  target: number;
  /** True when the target was explicitly persisted on the log entry. */
  hasRecordedTarget: boolean;
  /** Completion percentage capped at 0..100. */
  percent: number;
  /** Number of real updates recorded on this local day (when consolidated). */
  dayUpdateCount?: number;
  /** Timestamp of the first real update on this local day (when consolidated). */
  dayStartAt?: number;
  /** First real numeric value recorded on this local day (when consolidated). */
  firstOfDayValue?: number;
  /** First real completion percentage recorded on this local day (when consolidated). */
  firstOfDayPercent?: number;
  /** Lowest real completion percentage recorded on this local day (when consolidated). */
  dayMinPercent?: number;
  /** Highest real completion percentage recorded on this local day (when consolidated). */
  dayMaxPercent?: number;
}

export interface GoalProgressSeries {
  goalId: string;
  goalTitle: string;
  unit: string;
  target: number;
  points: GoalProgressPoint[];
}

export type TrendDirection = 'up' | 'down' | 'flat';

export interface GoalProgressSegment {
  from: GoalProgressPoint;
  to: GoalProgressPoint;
  direction: TrendDirection;
  deltaValue: number;
  deltaPercent: number;
}

export interface GoalMiniSeries {
  points: GoalProgressPoint[];
  segments: GoalProgressSegment[];
  latestDirection: TrendDirection;
  netDeltaPercent: number | null;
  totalObservations: number;
  maxPanOffset: number;
}

/**
 * Determine directional trend between two consecutive real observations.
 * Compares percentage first; if rounded percentages are equal, falls back
 * to raw numeric values so genuine smaller movements are still truthful.
 */
export function getTrendDirection(
  prev: { value: number; percent: number },
  curr: { value: number; percent: number },
): TrendDirection {
  if (curr.percent > prev.percent) return 'up';
  if (curr.percent < prev.percent) return 'down';
  if (curr.value > prev.value) return 'up';
  if (curr.value < prev.value) return 'down';
  return 'flat';
}

/**
 * Build directional segments strictly between consecutive real observations.
 * Returns [] when fewer than 2 observations exist (never fabricates a line).
 */
export function buildGoalSegments(points: GoalProgressPoint[]): GoalProgressSegment[] {
  if (points.length < 2) return [];
  const segments: GoalProgressSegment[] = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];
    segments.push({
      from,
      to,
      direction: getTrendDirection(from, to),
      deltaValue: Math.round((to.value - from.value) * 100) / 100,
      deltaPercent: to.percent - from.percent,
    });
  }
  return segments;
}

/**
 * Derive compact real-observation series for a single GoalCard mini-chart.
 * Reads strictly from persisted `goal.log` with zero fabricated backfill.
 * Supports optional horizontal panning over historical observations via `panOffset`.
 */
export function deriveGoalMiniSeries(goal: Goal, limit = 24, panOffset = 0): GoalMiniSeries {
  const safeLimit = Math.max(1, limit);
  const rawLog = Array.isArray(goal.log) ? goal.log : [];
  const allPoints: GoalProgressPoint[] = rawLog
    .filter((entry) => Number.isFinite(entry.at) && Number.isFinite(entry.value))
    .sort((a, b) => a.at - b.at)
    .map((entry) => {
      const hasRecordedTarget =
        typeof entry.target === 'number' && Number.isFinite(entry.target) && entry.target > 0;
      const effectiveTarget = hasRecordedTarget ? entry.target! : goal.target;
      const percent =
        effectiveTarget > 0
          ? Math.max(0, Math.min(100, Math.round((entry.value / effectiveTarget) * 100)))
          : 0;
      return {
        goalId: goal.id,
        goalTitle: goal.title,
        unit: goal.unit,
        at: entry.at,
        date: toKey(entry.at),
        value: entry.value,
        target: effectiveTarget,
        hasRecordedTarget,
        percent,
      };
    });

  const totalObservations = allPoints.length;
  const maxPanOffset = Math.max(0, totalObservations - safeLimit);
  const clampedOffset = Math.max(0, Math.min(maxPanOffset, Math.round(panOffset)));
  const endSlice = totalObservations - clampedOffset;
  const startSlice = Math.max(0, endSlice - safeLimit);
  const points = allPoints.slice(startSlice, endSlice);

  const segments = buildGoalSegments(points);
  const latestDirection: TrendDirection =
    segments.length > 0 ? segments[segments.length - 1].direction : 'flat';
  const netDeltaPercent =
    points.length >= 2 ? points[points.length - 1].percent - points[0].percent : null;

  return { points, segments, latestDirection, netDeltaPercent, totalObservations, maxPanOffset };
}

function consolidateDailyGoalPoints(points: GoalProgressPoint[]): GoalProgressPoint[] {
  if (points.length === 0) return [];
  const sorted = points.slice().sort((a, b) => a.at - b.at);
  const out: GoalProgressPoint[] = [];
  let i = 0;
  while (i < sorted.length) {
    const date = sorted[i].date;
    let j = i;
    while (j < sorted.length && sorted[j].date === date) j++;
    const dayEntries = sorted.slice(i, j);
    const first = dayEntries[0];
    const last = dayEntries[dayEntries.length - 1];
    let minPct = first.percent;
    let maxPct = first.percent;
    for (const e of dayEntries) {
      if (e.percent < minPct) minPct = e.percent;
      if (e.percent > maxPct) maxPct = e.percent;
    }
    out.push({
      ...last,
      dayUpdateCount: dayEntries.length,
      dayStartAt: first.at,
      firstOfDayValue: first.value,
      firstOfDayPercent: first.percent,
      dayMinPercent: minPct,
      dayMaxPercent: maxPct,
    });
    i = j;
  }
  return out;
}

export interface DerivedGoalProgress {
  startDate: DateKey;
  endDate: DateKey;
  startMs: number;
  endMs: number;
  series: GoalProgressSeries[];
  totalObservationsInPeriod: number;
  totalRawObservationsInPeriod: number;
  totalHistoricalObservations: number;
  earliestObservationAt: number | null;
  latestObservationAt: number | null;
}

/**
 * Derive real, chronological goal progress observations within the selected
 * time window. By default consolidates multiple same-day real updates into
 * one daily observation (final state of that day, preserving intraday summary).
 * Empty days produce ZERO points.
 */
export function deriveGoalProgressSeries(
  goals: Goal[],
  period: PerformancePeriod,
  selectedGoalId: string | 'all' = 'all',
  today: DateKey = todayKey(),
  options: GoalSeriesOptions = {},
): DerivedGoalProgress {
  const { windowOverride, consolidateDaily = true } = options;
  const days = getPeriodDays(period);
  const startMs = windowOverride ? windowOverride.startMs : fromKey(addDays(today, -days + 1)).getTime();
  const endMs = windowOverride ? windowOverride.endMs : fromKey(addDays(today, 1)).getTime() - 1;
  const startDate = windowOverride ? toKey(startMs) : addDays(today, -days + 1);
  const endDate = windowOverride ? toKey(endMs) : today;

  const filteredGoals =
    selectedGoalId === 'all' ? goals : goals.filter((g) => g.id === selectedGoalId);

  let totalHistoricalObservations = 0;
  let totalObservationsInPeriod = 0;
  let totalRawObservationsInPeriod = 0;
  let earliestObservationAt: number | null = null;
  let latestObservationAt: number | null = null;

  const series: GoalProgressSeries[] = filteredGoals.map((goal) => {
    const rawLog = Array.isArray(goal.log) ? goal.log : [];
    const validRawPoints: GoalProgressPoint[] = rawLog
      .filter((entry) => Number.isFinite(entry.at) && Number.isFinite(entry.value))
      .sort((a, b) => a.at - b.at)
      .map((entry) => {
        const hasRecordedTarget =
          typeof entry.target === 'number' && Number.isFinite(entry.target) && entry.target > 0;
        const effectiveTarget = hasRecordedTarget ? entry.target! : goal.target;
        const percent =
          effectiveTarget > 0
            ? Math.max(0, Math.min(100, Math.round((entry.value / effectiveTarget) * 100)))
            : 0;
        return {
          goalId: goal.id,
          goalTitle: goal.title,
          unit: goal.unit,
          at: entry.at,
          date: toKey(entry.at),
          value: entry.value,
          target: effectiveTarget,
          hasRecordedTarget,
          percent,
          dayUpdateCount: 1,
          dayStartAt: entry.at,
          firstOfDayValue: entry.value,
          firstOfDayPercent: percent,
          dayMinPercent: percent,
          dayMaxPercent: percent,
        };
      });

    for (const pt of validRawPoints) {
      if (earliestObservationAt === null || pt.at < earliestObservationAt) earliestObservationAt = pt.at;
      if (latestObservationAt === null || pt.at > latestObservationAt) latestObservationAt = pt.at;
    }

    const timeline = consolidateDaily ? consolidateDailyGoalPoints(validRawPoints) : validRawPoints;
    totalHistoricalObservations += timeline.length;

    const rawInPeriod = validRawPoints.filter((pt) => pt.at >= startMs && pt.at <= endMs);
    totalRawObservationsInPeriod += rawInPeriod.length;

    const points = timeline.filter((pt) => pt.at >= startMs && pt.at <= endMs);
    totalObservationsInPeriod += points.length;

    return {
      goalId: goal.id,
      goalTitle: goal.title,
      unit: goal.unit,
      target: goal.target,
      points,
    };
  });

  return {
    startDate,
    endDate,
    startMs,
    endMs,
    series,
    totalObservationsInPeriod,
    totalRawObservationsInPeriod,
    totalHistoricalObservations,
    earliestObservationAt,
    latestObservationAt,
  };
}

export interface GlobalGoalProgressPoint {
  at: number;
  date: DateKey;
  /** Arithmetic mean of capped 0..100% progress across included goals at `at`. */
  percent: number;
  /** Previous point's percent in the filtered series (null for first point). */
  previousPercent: number | null;
  /** percent - previousPercent (0 for first point). */
  deltaPercent: number;
  /** Direction relative to previous point ('flat' for first point). */
  direction: TrendDirection;
  /** Number of goals represented in this aggregate observation. */
  goalsCount: number;
  /** Number of completed goals at this observation. */
  completedCount: number;
  /** 'snapshot' for persisted GoalGlobalSnapshot; 'reconstructed' for provable pre-snapshot goal.log events. */
  source: 'snapshot' | 'reconstructed';
  reason: GoalGlobalSnapshotReason;
  /** Number of real global alterations recorded on this local day (when consolidated). */
  dayUpdateCount: number;
  /** Timestamp of the first real global alteration on this local day. */
  dayStartAt: number;
  /** First real global percentage recorded on this local day. */
  firstOfDayPercent: number;
  /** Lowest real global percentage recorded on this local day. */
  dayMinPercent: number;
  /** Highest real global percentage recorded on this local day. */
  dayMaxPercent: number;
}

export interface GlobalGoalProgressSegment {
  from: GlobalGoalProgressPoint;
  to: GlobalGoalProgressPoint;
  direction: TrendDirection;
  deltaPercent: number;
}

export interface DerivedGlobalGoalProgress {
  startDate: DateKey;
  endDate: DateKey;
  startMs: number;
  endMs: number;
  points: GlobalGoalProgressPoint[];
  segments: GlobalGoalProgressSegment[];
  latestDirection: TrendDirection;
  totalObservationsInPeriod: number;
  totalRawObservationsInPeriod: number;
  totalHistoricalObservations: number;
  earliestObservationAt: number | null;
  latestObservationAt: number | null;
}

interface RawGlobalObservation {
  at: number;
  date: DateKey;
  percent: number;
  goalsCount: number;
  completedCount: number;
  source: 'snapshot' | 'reconstructed';
  reason: GoalGlobalSnapshotReason;
  dayUpdateCount: number;
  dayStartAt: number;
  firstOfDayPercent: number;
  dayMinPercent: number;
  dayMaxPercent: number;
}

function consolidateDailyGlobalObservations(list: RawGlobalObservation[]): RawGlobalObservation[] {
  if (list.length === 0) return [];
  const sorted = list.slice().sort((a, b) => a.at - b.at);
  const out: RawGlobalObservation[] = [];
  let i = 0;
  while (i < sorted.length) {
    const date = sorted[i].date;
    let j = i;
    while (j < sorted.length && sorted[j].date === date) j++;
    const dayEntries = sorted.slice(i, j);
    const first = dayEntries[0];
    const last = dayEntries[dayEntries.length - 1];
    let minPct = first.percent;
    let maxPct = first.percent;
    for (const e of dayEntries) {
      if (e.percent < minPct) minPct = e.percent;
      if (e.percent > maxPct) maxPct = e.percent;
    }
    out.push({
      ...last,
      dayUpdateCount: dayEntries.length,
      dayStartAt: first.at,
      firstOfDayPercent: first.percent,
      dayMinPercent: minPct,
      dayMaxPercent: maxPct,
    });
    i = j;
  }
  return out;
}

/**
 * Reconstruct provable global snapshots strictly from real `goal.log` events
 * occurring before `firstSnapshotAt`. A goal enters the mean only once its
 * first real observation occurs — never backfilled before it existed and never
 * assumed for unlogged goals.
 */
export function reconstructPreSnapshotGlobalSnapshots(
  goals: Goal[],
  firstSnapshotAt: number,
): GoalGlobalSnapshot[] {
  if (goals.length === 0) return [];
  interface LogEvent {
    at: number;
    goalId: string;
    percent: number;
    completed: boolean;
  }
  const events: LogEvent[] = [];
  for (const goal of goals) {
    const rawLog = Array.isArray(goal.log) ? goal.log : [];
    for (const entry of rawLog) {
      if (!Number.isFinite(entry.at) || !Number.isFinite(entry.value)) continue;
      if (entry.at >= firstSnapshotAt) continue;
      const hasRecordedTarget =
        typeof entry.target === 'number' && Number.isFinite(entry.target) && entry.target > 0;
      const effectiveTarget = hasRecordedTarget ? entry.target! : goal.target;
      const percent =
        effectiveTarget > 0
          ? Math.max(0, Math.min(100, Math.round((entry.value / effectiveTarget) * 100)))
          : 0;
      events.push({
        at: entry.at,
        goalId: goal.id,
        percent,
        completed: effectiveTarget > 0 && entry.value >= effectiveTarget,
      });
    }
  }

  events.sort((a, b) => a.at - b.at || a.goalId.localeCompare(b.goalId));

  const reconstructed: GoalGlobalSnapshot[] = [];
  const knownByGoal = new Map<string, { percent: number; completed: boolean }>();
  let idx = 0;
  while (idx < events.length) {
    const batchAt = events[idx].at;
    while (idx < events.length && events[idx].at === batchAt) {
      const ev = events[idx];
      knownByGoal.set(ev.goalId, { percent: ev.percent, completed: ev.completed });
      idx++;
    }
    const goalsCount = knownByGoal.size;
    if (goalsCount === 0) continue;
    let sumPct = 0;
    let completedCount = 0;
    for (const st of knownByGoal.values()) {
      sumPct += st.percent;
      if (st.completed) completedCount++;
    }
    reconstructed.push({
      at: batchAt,
      avgPercent: Math.round(sumPct / goalsCount),
      goalsCount,
      completedCount,
      reason: 'progress',
    });
  }
  return reconstructed;
}

/**
 * Derive ONE unified global progress series across all goals.
 *
 * Methodology (matches ORBIT's existing global goal KPI average):
 *   avgPercent(t) = round( sum(goalPercent_i(t)) / count(goals_included_at_t) )
 *   where each goalPercent_i is capped at 0..100%.
 *
 * Never sums percentages directly.
 *
 * Data integrity:
 * - Priority 1: Real persisted `GoalGlobalSnapshot` entries (recorded on goal
 *   creation, progress log, target update, and deletion).
 * - Priority 2 (strictly before the first persisted snapshot): Provable
 *   reconstruction from real `goal.log` events ONLY. A goal enters the mean
 *   only once its first real observation occurs — never backfilled before it
 *   existed and never assumed for unlogged goals.
 * - Zero fabricated points, zero linear interpolation, zero OHLC candles.
 */
export function deriveGlobalGoalProgressSeries(
  goals: Goal[],
  snapshots: GoalGlobalSnapshot[] = [],
  period: PerformancePeriod,
  today: DateKey = todayKey(),
  options: GoalSeriesOptions = {},
): DerivedGlobalGoalProgress {
  const { windowOverride, consolidateDaily = true } = options;
  const days = getPeriodDays(period);
  const startMs = windowOverride ? windowOverride.startMs : fromKey(addDays(today, -days + 1)).getTime();
  const endMs = windowOverride ? windowOverride.endMs : fromKey(addDays(today, 1)).getTime() - 1;
  const startDate = windowOverride ? toKey(startMs) : addDays(today, -days + 1);
  const endDate = windowOverride ? toKey(endMs) : today;

  const sortedSnapshots = (Array.isArray(snapshots) ? snapshots : [])
    .filter((s) => Number.isFinite(s.at))
    .slice()
    .sort((a, b) => a.at - b.at);

  const firstSnapshotAt = sortedSnapshots.length > 0 ? sortedSnapshots[0].at : Infinity;

  const rawTimeline: RawGlobalObservation[] = [];

  // Pre-snapshot provable reconstruction strictly from real goal.log events
  const reconstructed = reconstructPreSnapshotGlobalSnapshots(goals, firstSnapshotAt);
  for (const snap of reconstructed) {
    if (typeof snap.avgPercent !== 'number' || !Number.isFinite(snap.avgPercent)) continue;
    rawTimeline.push({
      at: snap.at,
      date: toKey(snap.at),
      percent: snap.avgPercent,
      goalsCount: snap.goalsCount,
      completedCount: snap.completedCount,
      source: 'reconstructed',
      reason: snap.reason,
      dayUpdateCount: 1,
      dayStartAt: snap.at,
      firstOfDayPercent: snap.avgPercent,
      dayMinPercent: snap.avgPercent,
      dayMaxPercent: snap.avgPercent,
    });
  }

  // Append persisted snapshots with a valid global percentage
  for (const snap of sortedSnapshots) {
    if (typeof snap.avgPercent !== 'number' || !Number.isFinite(snap.avgPercent)) continue;
    const pct = Math.max(0, Math.min(100, Math.round(snap.avgPercent)));
    rawTimeline.push({
      at: snap.at,
      date: toKey(snap.at),
      percent: pct,
      goalsCount: snap.goalsCount,
      completedCount: snap.completedCount,
      source: 'snapshot',
      reason: snap.reason,
      dayUpdateCount: 1,
      dayStartAt: snap.at,
      firstOfDayPercent: pct,
      dayMinPercent: pct,
      dayMaxPercent: pct,
    });
  }

  rawTimeline.sort((a, b) => a.at - b.at);

  const earliestObservationAt = rawTimeline.length > 0 ? rawTimeline[0].at : null;
  const latestObservationAt = rawTimeline.length > 0 ? rawTimeline[rawTimeline.length - 1].at : null;

  const totalRawObservationsInPeriod = rawTimeline.filter((p) => p.at >= startMs && p.at <= endMs).length;
  const timeline = consolidateDaily ? consolidateDailyGlobalObservations(rawTimeline) : rawTimeline;

  const totalHistoricalObservations = timeline.length;
  const inPeriod = timeline.filter((p) => p.at >= startMs && p.at <= endMs);

  const points: GlobalGoalProgressPoint[] = inPeriod.map((raw, i) => {
    const prev = i > 0 ? inPeriod[i - 1] : null;
    const previousPercent = prev ? prev.percent : null;
    const deltaPercent = prev ? raw.percent - prev.percent : 0;
    const direction: TrendDirection = !prev
      ? 'flat'
      : raw.percent > prev.percent
        ? 'up'
        : raw.percent < prev.percent
          ? 'down'
          : 'flat';
    return {
      ...raw,
      previousPercent,
      deltaPercent,
      direction,
    };
  });

  const segments: GlobalGoalProgressSegment[] = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];
    segments.push({
      from,
      to,
      direction: to.direction,
      deltaPercent: to.deltaPercent,
    });
  }

  const latestDirection: TrendDirection =
    segments.length > 0 ? segments[segments.length - 1].direction : 'flat';

  return {
    startDate,
    endDate,
    startMs,
    endMs,
    points,
    segments,
    latestDirection,
    totalObservationsInPeriod: points.length,
    totalRawObservationsInPeriod,
    totalHistoricalObservations,
    earliestObservationAt,
    latestObservationAt,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Continuous Daily Evolution Series (No Period Filters, Compacted Pauses)
// Separates real persisted events from visual pause compaction:
// - Inactive days create ZERO observations, ZERO log writes, ZERO snapshots.
// - Long inactive spans compact smoothly into a subtle hold (<= 0.65 units)
//   so the chart never displays huge blank voids while keeping real dates exact.
// ─────────────────────────────────────────────────────────────────────────────

export interface ContinuousGoalPoint {
  at: number;
  date: DateKey;
  percent: number;
  previousPercent: number | null;
  deltaPercent: number;
  direction: TrendDirection;
  isFirst: boolean;
  isLatest: boolean;
  mode: 'global' | 'individual';
  /** Number of inactive calendar days strictly between the previous active day and this day. */
  pauseDays: number;
  /** True when pauseDays >= 1 (activity resumed after an inactive span). */
  isResumption: boolean;
  /** Compacted horizontal layout coordinate in logical step units (0 for first point). */
  layoutUnit: number;
  /** Logical coordinate where the compact pause hold ends and the resumption curve starts (null if consecutive). */
  holdEndUnit: number | null;
  dayUpdateCount: number;
  dayStartAt: number;
  firstOfDayPercent: number;
  dayMinPercent: number;
  dayMaxPercent: number;
  // Global fields
  goalsCount?: number;
  completedCount?: number;
  // Individual fields
  goalId?: string;
  goalTitle?: string;
  unit?: string;
  value?: number;
  previousValue?: number | null;
  deltaValue?: number;
  firstOfDayValue?: number;
  target?: number;
}

export interface ContinuousGoalSegment {
  fromIdx: number;
  toIdx: number;
  from: ContinuousGoalPoint;
  to: ContinuousGoalPoint;
  direction: TrendDirection;
  deltaPercent: number;
  pauseDays: number;
  isResumption: boolean;
  holdEndUnit: number | null;
}

export interface DerivedContinuousGoalSeries {
  points: ContinuousGoalPoint[];
  segments: ContinuousGoalSegment[];
  latestDirection: TrendDirection;
  totalDays: number;
  totalRawObservations: number;
  totalLayoutUnits: number;
}

/**
 * Logarithmic compact hold width for inactive spans.
 * Prevents huge blank gaps even across multi-week pauses while keeping a subtle
 * visual distinction between consecutive activity and resumption.
 */
export function computeCompactedPauseHoldUnits(pauseDays: number): number {
  if (!Number.isFinite(pauseDays) || pauseDays <= 0) return 0;
  return Math.min(0.65, Number((0.35 + 0.08 * Math.log(pauseDays)).toFixed(3)));
}

/**
 * Clamp horizontal pan offset in logical units.
 * Upper bound is strictly 0 (never allows navigating beyond the latest real observation).
 */
export function clampPanUnits(
  panUnits: number,
  totalLayoutUnits: number,
  visibleUnits: number,
): number {
  const maxPanBack = Math.max(0, totalLayoutUnits - visibleUnits);
  const clamped = Math.max(-maxPanBack, Math.min(0, panUnits));
  return clamped === 0 ? 0 : clamped;
}

export interface MonotoneCubicSegment {
  x1: number;
  y1: number;
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
  x2: number;
  y2: number;
}

/**
 * Fritsch–Carlson monotone cubic Hermite interpolation (overshoot-free).
 * Produces smooth professional curves between consecutive real observations
 * while mathematically guaranteeing control points stay strictly inside
 * [min(y1, y2), max(y1, y2)] — zero overshooting, zero invented oscillations.
 */
export function buildMonotoneCubicPath(
  pts: Array<{ x: number; y: number }>,
): MonotoneCubicSegment[] {
  const n = pts.length;
  if (n < 2) return [];

  const dx: number[] = new Array(n - 1);
  const dy: number[] = new Array(n - 1);
  const slopes: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1].x - pts[i].x;
    dy[i] = pts[i + 1].y - pts[i].y;
    slopes[i] = dx[i] === 0 ? 0 : dy[i] / dx[i];
  }

  const m: number[] = new Array(n).fill(0);
  m[0] = slopes[0];
  m[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    const sPrev = slopes[i - 1];
    const sCurr = slopes[i];
    if (sPrev === 0 || sCurr === 0 || sPrev * sCurr < 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      m[i] = (w1 + w2) / (w1 / sPrev + w2 / sCurr);
    }
  }

  const out: MonotoneCubicSegment[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const h = dx[i];
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));

    if (h === 0) {
      out.push({ x1: p1.x, y1: p1.y, cp1x: p1.x, cp1y: p1.y, cp2x: p2.x, cp2y: p2.y, x2: p2.x, y2: p2.y });
      continue;
    }

    let t1 = m[i];
    let t2 = m[i + 1];
    const s = slopes[i];
    if (s === 0) {
      t1 = 0;
      t2 = 0;
    } else {
      const alpha = t1 / s;
      const beta = t2 / s;
      const sumSq = alpha * alpha + beta * beta;
      if (sumSq > 9) {
        const tau = 3 / Math.sqrt(sumSq);
        t1 = tau * alpha * s;
        t2 = tau * beta * s;
      }
    }

    const cp1x = p1.x + h / 3;
    const cp1y = clampY(p1.y + (t1 * h) / 3);
    const cp2x = p2.x - h / 3;
    const cp2y = clampY(p2.y - (t2 * h) / 3);

    out.push({ x1: p1.x, y1: p1.y, cp1x, cp1y, cp2x, cp2y, x2: p2.x, y2: p2.y });
  }

  return out;
}

/**
 * Derive the full continuous daily series (global or individual) with NO
 * period-filter restriction. Same-day real alterations are consolidated into
 * 1 daily observation preserving intraday count/range; inactive spans are
 * visually compacted via `computeCompactedPauseHoldUnits`.
 */
export function deriveContinuousGoalSeries(
  goals: Goal[],
  snapshots: GoalGlobalSnapshot[] = [],
  selectedGoalId: string | 'all' = 'all',
): DerivedContinuousGoalSeries {
  const isGlobal = selectedGoalId === 'all';
  let totalRawObservations = 0;

  interface DailySeed {
    at: number;
    date: DateKey;
    percent: number;
    dayUpdateCount: number;
    dayStartAt: number;
    firstOfDayPercent: number;
    dayMinPercent: number;
    dayMaxPercent: number;
    goalsCount?: number;
    completedCount?: number;
    goalId?: string;
    goalTitle?: string;
    unit?: string;
    value?: number;
    firstOfDayValue?: number;
    target?: number;
  }

  let dailySeeds: DailySeed[] = [];

  if (isGlobal) {
    const sortedSnapshots = (Array.isArray(snapshots) ? snapshots : [])
      .filter((s) => Number.isFinite(s.at))
      .slice()
      .sort((a, b) => a.at - b.at);
    const firstSnapshotAt = sortedSnapshots.length > 0 ? sortedSnapshots[0].at : Infinity;
    const rawTimeline: RawGlobalObservation[] = [];

    const reconstructed = reconstructPreSnapshotGlobalSnapshots(goals, firstSnapshotAt);
    for (const snap of reconstructed) {
      if (typeof snap.avgPercent !== 'number' || !Number.isFinite(snap.avgPercent)) continue;
      rawTimeline.push({
        at: snap.at,
        date: toKey(snap.at),
        percent: snap.avgPercent,
        goalsCount: snap.goalsCount,
        completedCount: snap.completedCount,
        source: 'reconstructed',
        reason: snap.reason,
        dayUpdateCount: 1,
        dayStartAt: snap.at,
        firstOfDayPercent: snap.avgPercent,
        dayMinPercent: snap.avgPercent,
        dayMaxPercent: snap.avgPercent,
      });
    }

    for (const snap of sortedSnapshots) {
      if (typeof snap.avgPercent !== 'number' || !Number.isFinite(snap.avgPercent)) continue;
      const pct = Math.max(0, Math.min(100, Math.round(snap.avgPercent)));
      rawTimeline.push({
        at: snap.at,
        date: toKey(snap.at),
        percent: pct,
        goalsCount: snap.goalsCount,
        completedCount: snap.completedCount,
        source: 'snapshot',
        reason: snap.reason,
        dayUpdateCount: 1,
        dayStartAt: snap.at,
        firstOfDayPercent: pct,
        dayMinPercent: pct,
        dayMaxPercent: pct,
      });
    }

    rawTimeline.sort((a, b) => a.at - b.at);
    totalRawObservations = rawTimeline.length;
    const consolidated = consolidateDailyGlobalObservations(rawTimeline);
    dailySeeds = consolidated.map((p) => ({
      at: p.at,
      date: p.date,
      percent: p.percent,
      dayUpdateCount: p.dayUpdateCount,
      dayStartAt: p.dayStartAt,
      firstOfDayPercent: p.firstOfDayPercent,
      dayMinPercent: p.dayMinPercent,
      dayMaxPercent: p.dayMaxPercent,
      goalsCount: p.goalsCount,
      completedCount: p.completedCount,
    }));
  } else {
    const goal = goals.find((g) => g.id === selectedGoalId);
    if (goal) {
      const rawLog = Array.isArray(goal.log) ? goal.log : [];
      const rawPoints: GoalProgressPoint[] = rawLog
        .filter((entry) => Number.isFinite(entry.at) && Number.isFinite(entry.value))
        .sort((a, b) => a.at - b.at)
        .map((entry) => {
          const hasRecordedTarget =
            typeof entry.target === 'number' && Number.isFinite(entry.target) && entry.target > 0;
          const effectiveTarget = hasRecordedTarget ? entry.target! : goal.target;
          const percent =
            effectiveTarget > 0
              ? Math.max(0, Math.min(100, Math.round((entry.value / effectiveTarget) * 100)))
              : 0;
          return {
            goalId: goal.id,
            goalTitle: goal.title,
            unit: goal.unit,
            at: entry.at,
            date: toKey(entry.at),
            value: entry.value,
            target: effectiveTarget,
            hasRecordedTarget,
            percent,
            dayUpdateCount: 1,
            dayStartAt: entry.at,
            firstOfDayValue: entry.value,
            firstOfDayPercent: percent,
            dayMinPercent: percent,
            dayMaxPercent: percent,
          };
        });

      totalRawObservations = rawPoints.length;
      const consolidated = consolidateDailyGoalPoints(rawPoints);
      dailySeeds = consolidated.map((p) => ({
        at: p.at,
        date: p.date,
        percent: p.percent,
        dayUpdateCount: p.dayUpdateCount ?? 1,
        dayStartAt: p.dayStartAt ?? p.at,
        firstOfDayPercent: p.firstOfDayPercent ?? p.percent,
        dayMinPercent: p.dayMinPercent ?? p.percent,
        dayMaxPercent: p.dayMaxPercent ?? p.percent,
        goalId: p.goalId,
        goalTitle: p.goalTitle,
        unit: p.unit,
        value: p.value,
        firstOfDayValue: p.firstOfDayValue ?? p.value,
        target: p.target,
      }));
    }
  }

  let runningUnit = 0;
  const points: ContinuousGoalPoint[] = dailySeeds.map((seed, i, arr) => {
    const prev = i > 0 ? arr[i - 1] : null;
    const gapDays = prev ? Math.max(1, diffDays(prev.date, seed.date)) : 0;
    const pauseDays = prev ? Math.max(0, gapDays - 1) : 0;
    const isResumption = pauseDays >= 1;
    let holdEndUnit: number | null = null;
    if (i === 0) {
      runningUnit = 0;
    } else if (pauseDays === 0) {
      runningUnit += 1;
    } else {
      const holdW = computeCompactedPauseHoldUnits(pauseDays);
      holdEndUnit = runningUnit + holdW;
      runningUnit = holdEndUnit + 1;
    }

    const previousPercent = prev ? prev.percent : null;
    const deltaPercent = prev ? seed.percent - prev.percent : 0;
    const previousValue = !isGlobal && prev ? (prev.value ?? null) : null;
    const deltaValue =
      !isGlobal && prev && seed.value !== undefined && prev.value !== undefined
        ? Math.round((seed.value - prev.value) * 100) / 100
        : 0;
    const direction: TrendDirection = !prev
      ? 'flat'
      : isGlobal
        ? seed.percent > prev.percent
          ? 'up'
          : seed.percent < prev.percent
            ? 'down'
            : 'flat'
        : getTrendDirection(
            { value: prev.value ?? 0, percent: prev.percent },
            { value: seed.value ?? 0, percent: seed.percent },
          );

    return {
      ...seed,
      mode: isGlobal ? 'global' : 'individual',
      previousPercent,
      deltaPercent,
      direction,
      isFirst: i === 0,
      isLatest: i === arr.length - 1,
      pauseDays,
      isResumption,
      layoutUnit: runningUnit,
      holdEndUnit,
      previousValue,
      deltaValue,
    };
  });

  const segments: ContinuousGoalSegment[] = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];
    segments.push({
      fromIdx: i - 1,
      toIdx: i,
      from,
      to,
      direction: to.direction,
      deltaPercent: to.deltaPercent,
      pauseDays: to.pauseDays,
      isResumption: to.isResumption,
      holdEndUnit: to.holdEndUnit,
    });
  }

  const latestDirection: TrendDirection =
    segments.length > 0 ? segments[segments.length - 1].direction : 'flat';

  return {
    points,
    segments,
    latestDirection,
    totalDays: points.length,
    totalRawObservations,
    totalLayoutUnits: runningUnit,
  };
}
