import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGoalSegments,
  buildMonotoneCubicPath,
  clampPanOffsetMs,
  clampPanUnits,
  computeCompactedPauseHoldUnits,
  deriveContinuousGoalSeries,
  deriveGlobalGoalProgressSeries,
  deriveGoalMiniSeries,
  deriveGoalProgressSeries,
  getTrendDirection,
} from '../src/data/goalProgress';
import { PERIOD_OPTIONS, deriveGoalsHistory } from '../src/data/history';
import { mergeData, validateData } from '../src/data/schema';
import { reducer } from '../src/data/store';
import { emptyData, type Goal, type GoalGlobalSnapshot } from '../src/data/types';
import { addDays, fromKey } from '../src/lib/date';
import { setLang, t } from '../src/lib/i18n';

const msAt = (dateKey: string, hour = 12, minute = 0) => {
  const d = fromKey(dateKey);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
};

const makeGoal = (overrides: Partial<Goal> = {}): Goal => ({
  id: 'g_test',
  title: 'Exames Passados',
  description: '',
  targetDate: null,
  target: 7,
  current: 0,
  unit: 'exames',
  createdAt: msAt('2026-12-01'),
  updatedAt: msAt('2026-12-01'),
  completedAt: null,
  log: [],
  ...overrides,
});

afterEach(() => {
  setLang('en');
});

describe('Performance Markets — 4 periods & localization', () => {
  it('contains strictly 7D, 30D, 90D, and 1Y without ALL', () => {
    expect(PERIOD_OPTIONS.map((p) => p.key)).toEqual(['7D', '30D', '90D', '1Y']);
    expect(PERIOD_OPTIONS.some((p) => (p.key as string) === 'ALL')).toBe(false);
  });

  it('localizes 1Y as 1A in pt-MZ and 1Y in en', () => {
    setLang('pt-MZ');
    expect(t('overview.performance.period1Y')).toBe('1A');
    setLang('en');
    expect(t('overview.performance.period1Y')).toBe('1Y');
  });
});

describe('GoalLogEntry target schema validation & history', () => {
  it('accepts legacy goal logs without target and new logs with target', () => {
    const data = emptyData();
    data.goals = [
      makeGoal({
        id: 'g1',
        log: [
          { at: msAt('2026-12-10'), value: 2 },
          { at: msAt('2026-12-12'), value: 4, target: 7 },
        ],
      }),
    ];
    expect(() => validateData(data)).not.toThrow();
  });

  it('rejects non-positive goal log target values', () => {
    const data = emptyData();
    data.goals = [
      makeGoal({
        id: 'g1',
        log: [{ at: msAt('2026-12-10'), value: 2, target: 0 }],
      }),
    ];
    expect(() => validateData(data)).toThrow(/positive number/);
  });

  it('deriveGoalsHistory honors target recorded on GoalLogEntry', () => {
    const today = '2026-12-20';
    const d1 = addDays(today, -3);
    const d2 = addDays(today, -1);
    const goals: Goal[] = [
      makeGoal({
        id: 'g1',
        target: 10,
        current: 5,
        log: [
          { at: msAt(d1), value: 2, target: 5 }, // 40% with historical target 5
          { at: msAt(d2), value: 5, target: 10 }, // 50% with updated target 10
        ],
      }),
    ];
    const history = deriveGoalsHistory(goals, [], 7, today);
    const p1 = history.points.find((p) => p.date === d1);
    const p2 = history.points.find((p) => p.date === d2);
    expect(p1?.value).toBe(40);
    expect(p1?.isRealObservation).toBe(true);
    expect(p2?.value).toBe(50);
    expect(p2?.isRealObservation).toBe(true);
  });
});

describe('deriveGoalProgressSeries — zero fabrication guarantee', () => {
  const today = '2026-12-28';

  it('returns empty series when there are no goals', () => {
    const res = deriveGoalProgressSeries([], '30D', 'all', today);
    expect(res.series).toEqual([]);
    expect(res.totalObservationsInPeriod).toBe(0);
    expect(res.totalHistoricalObservations).toBe(0);
  });

  it('does NOT fabricate points for goals with empty log', () => {
    const goals = [makeGoal({ id: 'g1', current: 5, target: 10, log: [] })];
    const res = deriveGoalProgressSeries(goals, '30D', 'all', today);
    expect(res.series).toHaveLength(1);
    expect(res.series[0].points).toEqual([]);
    expect(res.totalObservationsInPeriod).toBe(0);
    expect(res.totalHistoricalObservations).toBe(0);
  });

  it('returns exactly 1 point for a goal with 1 real observation', () => {
    const d = addDays(today, -2);
    const goals = [
      makeGoal({
        id: 'g1',
        current: 2,
        target: 7,
        log: [{ at: msAt(d, 14, 30), value: 2, target: 7 }],
      }),
    ];
    const res = deriveGoalProgressSeries(goals, '30D', 'all', today);
    expect(res.totalObservationsInPeriod).toBe(1);
    expect(res.series[0].points[0]).toMatchObject({
      goalId: 'g1',
      date: d,
      value: 2,
      target: 7,
      hasRecordedTarget: true,
      percent: 29,
    });
  });

  it('plots multiple chronological points and respects period window & goal filter', () => {
    const dOld = addDays(today, -45);
    const d10 = addDays(today, -10);
    const d2 = addDays(today, -2);
    const goals = [
      makeGoal({
        id: 'g1',
        title: 'Goal A',
        target: 10,
        current: 8,
        log: [
          { at: msAt(dOld), value: 1, target: 10 },
          { at: msAt(d2), value: 8, target: 10 },
          { at: msAt(d10), value: 4, target: 10 },
        ],
      }),
      makeGoal({
        id: 'g2',
        title: 'Goal B',
        target: 4,
        current: 2,
        log: [{ at: msAt(d2), value: 2, target: 4 }],
      }),
    ];

    const r7 = deriveGoalProgressSeries(goals, '7D', 'all', today);
    expect(r7.totalObservationsInPeriod).toBe(2); // g1 d2 + g2 d2
    expect(r7.totalHistoricalObservations).toBe(4);

    const r30 = deriveGoalProgressSeries(goals, '30D', 'g1', today);
    expect(r30.series).toHaveLength(1);
    expect(r30.series[0].points.map((p) => p.date)).toEqual([d10, d2]);
    expect(r30.series[0].points.map((p) => p.percent)).toEqual([40, 80]);

    const r90 = deriveGoalProgressSeries(goals, '90D', 'g1', today);
    expect(r90.series[0].points.map((p) => p.date)).toEqual([dOld, d10, d2]);
  });

  it('reflects goal upsert, same-day consolidation, and deletion via store reducer', () => {
    let state = emptyData();
    const g = makeGoal({
      id: 'g1',
      target: 10,
      current: 5,
      log: [{ at: msAt(today, 9, 0), value: 5, target: 10 }],
    });
    state = reducer(state, { type: 'goal/upsert', goal: g });
    expect(deriveGoalProgressSeries(state.goals, '7D', 'all', today).totalObservationsInPeriod).toBe(1);

    const updated = {
      ...g,
      current: 10,
      log: [...g.log, { at: msAt(today, 11, 0), value: 10, target: 10 }],
    };
    state = reducer(state, { type: 'goal/upsert', goal: updated });
    const afterUpdate = deriveGoalProgressSeries(state.goals, '7D', 'all', today);
    // Consolidated daily view keeps 1 point per active day with final state & intraday count
    expect(afterUpdate.totalObservationsInPeriod).toBe(1);
    expect(afterUpdate.totalRawObservationsInPeriod).toBe(2);
    expect(afterUpdate.series[0].points[0].percent).toBe(100);
    expect(afterUpdate.series[0].points[0].dayUpdateCount).toBe(2);
    expect(afterUpdate.series[0].points[0].firstOfDayPercent).toBe(50);

    // Raw mode still exposes both entries when explicitly requested
    const afterRaw = deriveGoalProgressSeries(state.goals, '7D', 'all', today, { consolidateDaily: false });
    expect(afterRaw.totalObservationsInPeriod).toBe(2);

    state = reducer(state, { type: 'goal/delete', id: 'g1' });
    expect(deriveGoalProgressSeries(state.goals, '7D', 'all', today).totalObservationsInPeriod).toBe(0);
  });
});

describe('Goal directional trend helpers', () => {
  const today = '2026-12-28';

  it('classifies up, down, and flat accurately using percent and value fallback', () => {
    expect(getTrendDirection({ value: 2, percent: 29 }, { value: 4, percent: 57 })).toBe('up');
    expect(getTrendDirection({ value: 5, percent: 71 }, { value: 3, percent: 43 })).toBe('down');
    expect(getTrendDirection({ value: 4, percent: 57 }, { value: 4, percent: 57 })).toBe('flat');
    // Same rounded percent, small real numeric delta
    expect(getTrendDirection({ value: 100, percent: 50 }, { value: 100.4, percent: 50 })).toBe('up');
    expect(getTrendDirection({ value: 100.4, percent: 50 }, { value: 100, percent: 50 })).toBe('down');
  });

  it('buildGoalSegments returns empty for 0 or 1 observation and directional segments for 2+', () => {
    expect(buildGoalSegments([])).toEqual([]);
    const single = deriveGoalProgressSeries(
      [makeGoal({ log: [{ at: msAt(today, 9, 0), value: 2, target: 7 }] })],
      '7D',
      'all',
      today,
    ).series[0].points;
    expect(buildGoalSegments(single)).toEqual([]);

    const multi = deriveGoalProgressSeries(
      [
        makeGoal({
          log: [
            { at: msAt(addDays(today, -3), 9, 0), value: 2, target: 7 },
            { at: msAt(addDays(today, -2), 10, 0), value: 5, target: 7 },
            { at: msAt(addDays(today, -1), 11, 0), value: 5, target: 7 },
            { at: msAt(today, 12, 0), value: 3, target: 7 },
          ],
        }),
      ],
      '7D',
      'all',
      today,
    ).series[0].points;
    const segs = buildGoalSegments(multi);
    expect(segs.map((s) => s.direction)).toEqual(['up', 'flat', 'down']);
    expect(segs.map((s) => s.deltaValue)).toEqual([3, 0, -2]);
  });

  it('deriveGoalMiniSeries preserves real entries chronologically and caps at limit', () => {
    const empty = deriveGoalMiniSeries(makeGoal({ log: [] }));
    expect(empty.points).toEqual([]);
    expect(empty.segments).toEqual([]);
    expect(empty.netDeltaPercent).toBeNull();

    const g = makeGoal({
      target: 10,
      log: [
        { at: msAt(today, 12, 0), value: 8, target: 10 },
        { at: msAt(today, 9, 0), value: 2, target: 10 },
        { at: msAt(today, 10, 0), value: 5, target: 10 },
        { at: msAt(today, 11, 0), value: 4, target: 10 },
      ],
    });
    const mini = deriveGoalMiniSeries(g, 3);
    expect(mini.points.map((p) => p.value)).toEqual([5, 4, 8]);
    expect(mini.segments.map((s) => s.direction)).toEqual(['down', 'up']);
    expect(mini.latestDirection).toBe('up');
    expect(mini.netDeltaPercent).toBe(30);
    expect(mini.totalObservations).toBe(4);
    expect(mini.maxPanOffset).toBe(1);

    const pannedOlder = deriveGoalMiniSeries(g, 3, 1);
    expect(pannedOlder.points.map((p) => p.value)).toEqual([2, 5, 4]);
    const clampedTooFar = deriveGoalMiniSeries(g, 3, 99);
    expect(clampedTooFar.points.map((p) => p.value)).toEqual([2, 5, 4]);
    const clampedNegative = deriveGoalMiniSeries(g, 3, -5);
    expect(clampedNegative.points.map((p) => p.value)).toEqual([5, 4, 8]);
  });
});

describe('GoalGlobalSnapshot schema validation, merge & reducer recording', () => {
  const today = '2026-12-28';

  it('defaults missing goalGlobalHistory to [] for backward compatibility with legacy data', () => {
    const legacy = emptyData() as unknown as Record<string, unknown>;
    delete legacy.goalGlobalHistory;
    const validated = validateData(legacy);
    expect(validated.goalGlobalHistory).toEqual([]);
  });

  it('validates valid GoalGlobalSnapshot entries and rejects invalid values', () => {
    const data = emptyData();
    data.goalGlobalHistory = [
      { at: msAt(today, 9, 0), avgPercent: 50, goalsCount: 2, completedCount: 1, reason: 'progress', goalId: 'g1' },
      { at: msAt(today, 10, 0), avgPercent: null, goalsCount: 0, completedCount: 0, reason: 'deleted', goalId: 'g1' },
    ];
    expect(() => validateData(data)).not.toThrow();

    const badPct = emptyData();
    badPct.goalGlobalHistory = [
      { at: msAt(today, 9, 0), avgPercent: 120, goalsCount: 1, completedCount: 1, reason: 'progress' },
    ];
    expect(() => validateData(badPct)).toThrow(/≤ 100/);

    const badReason = emptyData();
    badReason.goalGlobalHistory = [
      {
        at: msAt(today, 9, 0),
        avgPercent: 50,
        goalsCount: 1,
        completedCount: 0,
        reason: 'invalid' as GoalGlobalSnapshot['reason'],
      },
    ];
    expect(() => validateData(badReason)).toThrow(/must be one of/);
  });

  it('mergeData merges and deduplicates goalGlobalHistory chronologically', () => {
    const t1 = msAt(today, 9, 0);
    const t2 = msAt(today, 11, 0);
    const t3 = msAt(today, 10, 0);
    const a = emptyData();
    a.goalGlobalHistory = [
      { at: t1, avgPercent: 25, goalsCount: 2, completedCount: 0, reason: 'created', goalId: 'g1' },
      { at: t2, avgPercent: 75, goalsCount: 2, completedCount: 1, reason: 'progress', goalId: 'g2' },
    ];
    const b = emptyData();
    b.goalGlobalHistory = [
      { at: t1, avgPercent: 25, goalsCount: 2, completedCount: 0, reason: 'created', goalId: 'g1' },
      { at: t3, avgPercent: 50, goalsCount: 2, completedCount: 0, reason: 'progress', goalId: 'g1' },
    ];
    const merged = mergeData(a, b);
    expect(merged.goalGlobalHistory.map((s) => s.at)).toEqual([t1, t3, t2]);
    expect(merged.goalGlobalHistory.map((s) => s.avgPercent)).toEqual([25, 50, 75]);
  });

  it('records accurate arithmetic-mean snapshots on goal create, progress, target update, and delete', () => {
    let state = emptyData();

    // Create goal 1 at 50% (5/10)
    const g1 = makeGoal({ id: 'g1', title: 'G1', current: 5, target: 10, updatedAt: msAt(today, 9, 0) });
    state = reducer(state, { type: 'goal/upsert', goal: g1 });
    expect(state.goalGlobalHistory).toHaveLength(1);
    expect(state.goalGlobalHistory[0]).toMatchObject({ avgPercent: 50, goalsCount: 1, completedCount: 0, reason: 'created' });

    // Create goal 2 at 100% (4/4) -> mean (50 + 100) / 2 = 75% (never summed to 150%)
    const g2 = makeGoal({ id: 'g2', title: 'G2', current: 4, target: 4, updatedAt: msAt(today, 10, 0) });
    state = reducer(state, { type: 'goal/upsert', goal: g2 });
    expect(state.goalGlobalHistory).toHaveLength(2);
    expect(state.goalGlobalHistory[1]).toMatchObject({ avgPercent: 75, goalsCount: 2, completedCount: 1, reason: 'created' });

    // Title-only edit must NOT add a spurious snapshot
    state = reducer(state, {
      type: 'goal/upsert',
      goal: { ...g1, title: 'G1 Renamed', updatedAt: msAt(today, 10, 30) },
    });
    expect(state.goalGlobalHistory).toHaveLength(2);

    // Progress decrease on g1 (5 -> 2 => 20%) -> mean (20 + 100) / 2 = 60%
    state = reducer(state, {
      type: 'goal/upsert',
      goal: { ...g1, title: 'G1 Renamed', current: 2, updatedAt: msAt(today, 11, 0) },
    });
    expect(state.goalGlobalHistory[2]).toMatchObject({ avgPercent: 60, goalsCount: 2, completedCount: 1, reason: 'progress' });

    // Target change on g1 (10 -> 4 => 2/4 = 50%) -> mean (50 + 100) / 2 = 75%
    state = reducer(state, {
      type: 'goal/upsert',
      goal: { ...g1, title: 'G1 Renamed', current: 2, target: 4, updatedAt: msAt(today, 12, 0) },
    });
    expect(state.goalGlobalHistory[3]).toMatchObject({ avgPercent: 75, goalsCount: 2, completedCount: 1, reason: 'updated' });

    // Delete g2 -> only g1 (50%) remains
    state = reducer(state, {
      type: 'goal/delete',
      id: 'g2',
      activity: { id: 'a_del', kind: 'goal', verb: 'activity.deletedGoal', label: 'G2', refId: null, at: msAt(today, 13, 0) },
    });
    expect(state.goalGlobalHistory[4]).toMatchObject({ avgPercent: 50, goalsCount: 1, completedCount: 0, reason: 'deleted' });

    // Delete last goal -> avgPercent is null (0 goals remaining)
    state = reducer(state, {
      type: 'goal/delete',
      id: 'g1',
      activity: { id: 'a_del2', kind: 'goal', verb: 'activity.deletedGoal', label: 'G1', refId: null, at: msAt(today, 14, 0) },
    });
    expect(state.goalGlobalHistory[5]).toMatchObject({ avgPercent: null, goalsCount: 0, completedCount: 0, reason: 'deleted' });
  });

  it('preserves provable pre-snapshot goal.log observations in goalGlobalHistory when a legacy goal is deleted', () => {
    const tLog1 = msAt(addDays(today, -3), 9, 0);
    const tSnap1 = msAt(addDays(today, -1), 10, 0);
    const tDel = msAt(today, 11, 0);
    let state = emptyData();
    state.goals = [
      makeGoal({
        id: 'g_legacy',
        title: 'Legacy Goal',
        current: 6,
        target: 10,
        log: [{ at: tLog1, value: 5, target: 10 }],
      }),
      makeGoal({
        id: 'g_keep',
        title: 'Keep Goal',
        current: 4,
        target: 4,
        log: [],
      }),
    ];
    state.goalGlobalHistory = [
      { at: tSnap1, avgPercent: 80, goalsCount: 2, completedCount: 1, reason: 'progress', goalId: 'g_legacy' },
    ];

    state = reducer(state, {
      type: 'goal/delete',
      id: 'g_legacy',
      activity: { id: 'a_del_leg', kind: 'goal', verb: 'activity.deletedGoal', label: 'Legacy Goal', refId: null, at: tDel },
    });

    expect(state.goalGlobalHistory).toHaveLength(3);
    expect(state.goalGlobalHistory[0]).toMatchObject({ at: tLog1, avgPercent: 50, goalsCount: 1, completedCount: 0, reason: 'progress' });
    expect(state.goalGlobalHistory[1]).toMatchObject({ at: tSnap1, avgPercent: 80, goalsCount: 2, completedCount: 1, reason: 'progress' });
    expect(state.goalGlobalHistory[2]).toMatchObject({ at: tDel, avgPercent: 100, goalsCount: 1, completedCount: 1, reason: 'deleted', goalId: 'g_legacy' });

    const series = deriveGlobalGoalProgressSeries(state.goals, state.goalGlobalHistory, '30D', today);
    expect(series.points.map((p) => p.percent)).toEqual([50, 80, 100]);
  });
});

describe('deriveGlobalGoalProgressSeries — single global synthesis & zero fabrication', () => {
  const today = '2026-12-28';

  it('returns empty for zero goals/logs/snapshots and does not fabricate history for unlogged goals', () => {
    expect(deriveGlobalGoalProgressSeries([], [], '30D', today).points).toEqual([]);

    const unlogged = [makeGoal({ id: 'g1', current: 6, target: 10, log: [] })];
    const res = deriveGlobalGoalProgressSeries(unlogged, [], '30D', today);
    expect(res.points).toEqual([]);
    expect(res.segments).toEqual([]);
    expect(res.totalHistoricalObservations).toBe(0);
  });

  it('reconstructs pre-snapshot global series ONLY from real goal.log events without backfilling goals before their first log', () => {
    const d1 = addDays(today, -10);
    const d2 = addDays(today, -5);
    const d3 = addDays(today, -2);
    const goals = [
      makeGoal({
        id: 'g1',
        target: 10,
        current: 8,
        log: [
          { at: msAt(d1, 9, 0), value: 5, target: 10 }, // 50% (only g1 provable at d1!)
          { at: msAt(d3, 9, 0), value: 8, target: 10 }, // 80%
        ],
      }),
      makeGoal({
        id: 'g2',
        target: 4,
        current: 4,
        log: [
          { at: msAt(d2, 9, 0), value: 4, target: 4 }, // 100% (g2 joins at d2 -> mean(50,100)=75%)
        ],
      }),
      makeGoal({
        id: 'g_unlogged',
        target: 10,
        current: 10,
        log: [], // Must NEVER distort past reconstructed points
      }),
    ];

    const res = deriveGlobalGoalProgressSeries(goals, [], '30D', today);
    expect(res.points.map((p) => p.percent)).toEqual([50, 75, 90]);
    expect(res.points.map((p) => p.goalsCount)).toEqual([1, 2, 2]);
    expect(res.points.map((p) => p.completedCount)).toEqual([0, 1, 1]);
    expect(res.points.every((p) => p.source === 'reconstructed')).toBe(true);
    expect(res.segments.map((s) => s.direction)).toEqual(['up', 'up']);
  });

  it('hands off cleanly from pre-snapshot goal.log events to persisted snapshots and consolidates same-day updates', () => {
    const d1 = addDays(today, -10);
    const d2 = addDays(today, -3);
    const d3 = addDays(today, -2);
    const d4 = addDays(today, -1);
    const snapAt = msAt(d2, 10, 0);
    const goals = [
      makeGoal({
        id: 'g1',
        target: 10,
        current: 4,
        log: [
          { at: msAt(d1, 9, 0), value: 6, target: 10 }, // 60% pre-snapshot
          { at: snapAt, value: 4, target: 10 }, // same timestamp as snapshot -> must NOT duplicate
        ],
      }),
    ];
    const snapshots: GoalGlobalSnapshot[] = [
      { at: snapAt, avgPercent: 40, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: msAt(d3, 12, 0), avgPercent: 40, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: msAt(d4, 14, 0), avgPercent: 80, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
    ];

    const res = deriveGlobalGoalProgressSeries(goals, snapshots, '30D', today);
    expect(res.points).toHaveLength(4);
    expect(res.points.map((p) => p.source)).toEqual(['reconstructed', 'snapshot', 'snapshot', 'snapshot']);
    expect(res.points.map((p) => p.percent)).toEqual([60, 40, 40, 80]);
    expect(res.segments.map((s) => s.direction)).toEqual(['down', 'flat', 'up']);
    expect(res.segments.map((s) => s.deltaPercent)).toEqual([-20, 0, 40]);

    // Period filtering works strictly on real timestamps
    const r7 = deriveGlobalGoalProgressSeries(goals, snapshots, '7D', today);
    expect(r7.points.map((p) => p.percent)).toEqual([40, 40, 80]);
    expect(r7.segments.map((s) => s.direction)).toEqual(['flat', 'up']);

    // Same-day multiple global alterations consolidate into 1 daily point preserving intraday range
    const sameDaySnaps: GoalGlobalSnapshot[] = [
      { at: msAt(d4, 9, 0), avgPercent: 20, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: msAt(d4, 12, 0), avgPercent: 90, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: msAt(d4, 16, 0), avgPercent: 60, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
    ];
    const consolidated = deriveGlobalGoalProgressSeries([], sameDaySnaps, '7D', today);
    expect(consolidated.points).toHaveLength(1);
    expect(consolidated.totalRawObservationsInPeriod).toBe(3);
    expect(consolidated.points[0]).toMatchObject({
      percent: 60,
      dayUpdateCount: 3,
      firstOfDayPercent: 20,
      dayMinPercent: 20,
      dayMaxPercent: 90,
    });
  });

  it('handles 1 observation cleanly with 0 segments', () => {
    const snapshots: GoalGlobalSnapshot[] = [
      { at: msAt(today, 10, 0), avgPercent: 57, goalsCount: 1, completedCount: 0, reason: 'created', goalId: 'g1' },
    ];
    const res = deriveGlobalGoalProgressSeries([], snapshots, '30D', today);
    expect(res.points).toHaveLength(1);
    expect(res.segments).toEqual([]);
    expect(res.latestDirection).toBe('flat');
  });
});

describe('7D window boundary & multi-day distribution (global & individual)', () => {
  const today = '2026-12-28';
  const startDay = addDays(today, -6); // 2026-12-22
  const exactStartMs = fromKey(startDay).getTime(); // 2026-12-22 00:00:00.000 local
  const justBeforeStartMs = exactStartMs - 1; // 2026-12-21 23:59:59.999 local

  const timestamps = {
    old8d: msAt(addDays(today, -8), 12, 0), // 2026-12-20 — EXCLUDED
    beforeBoundary: justBeforeStartMs, // 2026-12-21 23:59:59.999 — EXCLUDED
    exactBoundary: exactStartMs, // 2026-12-22 00:00:00.000 — INCLUDED
    d6: msAt(addDays(today, -6), 12, 0), // 2026-12-22 — INCLUDED
    d5: msAt(addDays(today, -5), 9, 0), // 2026-12-23 — INCLUDED
    d3: msAt(addDays(today, -3), 16, 0), // 2026-12-25 — INCLUDED
    d2: msAt(addDays(today, -2), 10, 0), // 2026-12-26 — INCLUDED
    today24h: msAt(today, 14, 0), // 2026-12-28 — INCLUDED
  };

  it('global snapshots: includes exact 7D boundary and all days d-6..d-0, excludes older, fabricates zero empty days', () => {
    const snapshots: GoalGlobalSnapshot[] = [
      { at: timestamps.old8d, avgPercent: 10, goalsCount: 1, completedCount: 0, reason: 'created', goalId: 'g1' },
      { at: timestamps.beforeBoundary, avgPercent: 20, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: timestamps.exactBoundary, avgPercent: 30, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: timestamps.d6, avgPercent: 35, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: timestamps.d5, avgPercent: 45, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: timestamps.d3, avgPercent: 40, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: timestamps.d2, avgPercent: 60, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: timestamps.today24h, avgPercent: 80, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
    ];

    const r7 = deriveGlobalGoalProgressSeries([], snapshots, '7D', today);
    expect(r7.startDate).toBe(startDay);
    expect(r7.endDate).toBe(today);
    // exactBoundary (00:00) and d6 (12:00) fall on the same day -> consolidated to final state 35% (count=2, first=30%)
    expect(r7.points.map((p) => p.percent)).toEqual([35, 45, 40, 60, 80]);
    expect(r7.points[0]).toMatchObject({ percent: 35, firstOfDayPercent: 30, dayUpdateCount: 2 });
    expect(r7.points.every((p) => p.at >= exactStartMs && p.at <= r7.endMs)).toBe(true);
    // Empty days (d-4 and d-1) MUST NOT have fabricated observations
    expect(r7.points.some((p) => p.date === addDays(today, -4))).toBe(false);
    expect(r7.points.some((p) => p.date === addDays(today, -1))).toBe(false);
    expect(r7.segments.map((s) => s.direction)).toEqual(['up', 'down', 'up', 'up']);

    // Raw mode confirms exactBoundary (30%) at 00:00:00.000 IS included while beforeBoundary (20%) is excluded
    const r7Raw = deriveGlobalGoalProgressSeries([], snapshots, '7D', today, { consolidateDaily: false });
    expect(r7Raw.points.map((p) => p.percent)).toEqual([30, 35, 45, 40, 60, 80]);

    // Wider periods include earlier observations
    const r30 = deriveGlobalGoalProgressSeries([], snapshots, '30D', today);
    expect(r30.points.map((p) => p.percent)).toEqual([10, 20, 35, 45, 40, 60, 80]);
  });

  it('pre-snapshot goal.log & individual goal series enforce exact 7D window boundaries', () => {
    const goal = makeGoal({
      id: 'g_7d',
      target: 10,
      current: 8,
      log: [
        { at: timestamps.old8d, value: 1, target: 10 },
        { at: timestamps.beforeBoundary, value: 2, target: 10 },
        { at: timestamps.exactBoundary, value: 3, target: 10 },
        { at: timestamps.d5, value: 5, target: 10 },
        { at: timestamps.d3, value: 4, target: 10 },
        { at: timestamps.d2, value: 6, target: 10 },
        { at: timestamps.today24h, value: 8, target: 10 },
      ],
    });

    const g7 = deriveGlobalGoalProgressSeries([goal], [], '7D', today);
    expect(g7.points.map((p) => p.percent)).toEqual([30, 50, 40, 60, 80]);

    const i7 = deriveGoalProgressSeries([goal], '7D', 'g_7d', today);
    expect(i7.startDate).toBe(startDay);
    expect(i7.series[0].points.map((p) => p.percent)).toEqual([30, 50, 40, 60, 80]);

    const i30 = deriveGoalProgressSeries([goal], '30D', 'g_7d', today);
    expect(i30.series[0].points.map((p) => p.percent)).toEqual([10, 20, 30, 50, 40, 60, 80]);

    const i90 = deriveGoalProgressSeries([goal], '90D', 'g_7d', today);
    expect(i90.series[0].points).toHaveLength(7);

    const i1Y = deriveGoalProgressSeries([goal], '1Y', 'g_7d', today);
    expect(i1Y.series[0].points).toHaveLength(7);
  });

  it('clampPanOffsetMs and windowOverride pan cleanly into history without future dates', () => {
    const baseEndMs = fromKey(addDays(today, 1)).getTime() - 1;
    const sevenDaysMs = 7 * 86_400_000;
    const earliestAt = msAt(addDays(today, -30), 10, 0);

    // Never allows future navigation
    expect(clampPanOffsetMs(5 * 86_400_000, baseEndMs, sevenDaysMs, earliestAt)).toBe(0);
    // Returns 0 when no history exists
    expect(clampPanOffsetMs(-5 * 86_400_000, baseEndMs, sevenDaysMs, null)).toBe(0);
    // Clamps strictly at historical limit
    const minPan = clampPanOffsetMs(-999 * 86_400_000, baseEndMs, sevenDaysMs, earliestAt);
    expect(minPan).toBeLessThan(0);
    expect(baseEndMs + minPan - sevenDaysMs).toBeLessThanOrEqual(earliestAt);

    // Shifting a 7D window back by 14 days preserves exact 7-day span and reveals older real events
    const oldSnap: GoalGlobalSnapshot[] = [
      { at: msAt(addDays(today, -18), 9, 0), avgPercent: 25, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: msAt(addDays(today, -15), 9, 0), avgPercent: 55, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
      { at: msAt(today, 10, 0), avgPercent: 90, goalsCount: 1, completedCount: 0, reason: 'progress', goalId: 'g1' },
    ];
    const shiftedEnd = baseEndMs - 14 * 86_400_000;
    const shiftedStart = shiftedEnd - sevenDaysMs + 1;
    const panned = deriveGlobalGoalProgressSeries([], oldSnap, '7D', today, {
      windowOverride: { startMs: shiftedStart, endMs: shiftedEnd },
    });
    expect(panned.points.map((p) => p.percent)).toEqual([25, 55]);
    expect(panned.endMs - panned.startMs + 1).toBe(sevenDaysMs);
    expect(panned.earliestObservationAt).toBe(oldSnap[0].at);
  });
});

describe('Continuous daily evolution series, compacted pauses & monotone curves', () => {
  const today = '2026-12-28';

  it('compacts inactive spans logarithmically without huge voids and never fabricates points', () => {
    expect(computeCompactedPauseHoldUnits(0)).toBe(0);
    expect(computeCompactedPauseHoldUnits(-3)).toBe(0);
    const hold1 = computeCompactedPauseHoldUnits(1);
    const hold10 = computeCompactedPauseHoldUnits(10);
    const hold40 = computeCompactedPauseHoldUnits(40);
    expect(hold1).toBeGreaterThan(0.3);
    expect(hold10).toBeGreaterThan(hold1);
    expect(hold40).toBeLessThanOrEqual(0.65);
  });

  it('handles single observation, empty state, consecutive days, pauses, and resumptions (global & individual)', () => {
    expect(deriveContinuousGoalSeries([], [], 'all').points).toEqual([]);
    expect(deriveContinuousGoalSeries([], [], 'all').totalLayoutUnits).toBe(0);

    const g1 = makeGoal({
      id: 'g_cont',
      target: 10,
      current: 9,
      log: [
        { at: msAt(addDays(today, -45), 9, 0), value: 2, target: 10 }, // 20%
        { at: msAt(addDays(today, -15), 10, 0), value: 6, target: 10 }, // 60% (resumption after 29 inactive days -> up)
        { at: msAt(addDays(today, -14), 11, 0), value: 4, target: 10 }, // 40% (consecutive day -> down)
        { at: msAt(addDays(today, -13), 12, 0), value: 4, target: 10 }, // 40% (consecutive day -> flat)
        { at: msAt(addDays(today, -2), 9, 0), value: 3, target: 10 }, // intraday 1
        { at: msAt(addDays(today, -2), 18, 0), value: 8, target: 10 }, // 80% (resumption after 10 inactive days -> up, consolidated count=2)
        { at: msAt(today, 14, 0), value: 9, target: 10 }, // 90% (resumption after 1 inactive day -> up)
      ],
    });

    const single = deriveContinuousGoalSeries(
      [makeGoal({ id: 'g_single', log: [{ at: msAt(today, 10, 0), value: 5, target: 10 }] })],
      [],
      'g_single',
    );
    expect(single.points).toHaveLength(1);
    expect(single.segments).toEqual([]);

    // Individual continuous series
    const indiv = deriveContinuousGoalSeries([g1], [], 'g_cont');
    expect(indiv.totalDays).toBe(6);
    expect(indiv.totalRawObservations).toBe(7);
    expect(indiv.points.map((p) => p.percent)).toEqual([20, 60, 40, 40, 80, 90]);
    expect(indiv.points.map((p) => p.pauseDays)).toEqual([0, 29, 0, 0, 10, 1]);
    expect(indiv.points.map((p) => p.isResumption)).toEqual([false, true, false, false, true, true]);
    expect(indiv.points.map((p) => p.direction)).toEqual(['flat', 'up', 'down', 'flat', 'up', 'up']);
    expect(indiv.points[4]).toMatchObject({ dayUpdateCount: 2, firstOfDayPercent: 30, dayMinPercent: 30, dayMaxPercent: 80 });
    // Multi-week pause (29 inactive days) MUST stay compacted (<= 1.65 units, never 29x!)
    const multiWeekDelta = indiv.points[1].layoutUnit - indiv.points[0].layoutUnit;
    expect(multiWeekDelta).toBeLessThanOrEqual(1.65);

    // Original timestamp strictly preserved
    expect(indiv.points[4].at).toBe(msAt(addDays(today, -2), 18, 0));

    // Global continuous series produces identical compacted structure from reconstructed real logs
    const global = deriveContinuousGoalSeries([g1], [], 'all');
    expect(global.totalDays).toBe(6);
    expect(global.points.map((p) => p.percent)).toEqual([20, 60, 40, 40, 80, 90]);
    expect(global.points.map((p) => p.isResumption)).toEqual([false, true, false, false, true, true]);
  });

  it('buildMonotoneCubicPath guarantees zero overshooting across up-down-flat-up waveforms', () => {
    const pts = [
      { x: 0, y: 100 },
      { x: 40, y: 20 },
      { x: 80, y: 80 },
      { x: 120, y: 80 },
      { x: 160, y: 10 },
      { x: 200, y: 60 },
    ];
    const segs = buildMonotoneCubicPath(pts);
    expect(segs).toHaveLength(pts.length - 1);
    for (const s of segs) {
      const minY = Math.min(s.y1, s.y2);
      const maxY = Math.max(s.y1, s.y2);
      expect(s.cp1y).toBeGreaterThanOrEqual(minY - 1e-6);
      expect(s.cp1y).toBeLessThanOrEqual(maxY + 1e-6);
      expect(s.cp2y).toBeGreaterThanOrEqual(minY - 1e-6);
      expect(s.cp2y).toBeLessThanOrEqual(maxY + 1e-6);
    }
  });

  it('clampPanUnits blocks future navigation and clamps cleanly at historical bounds', () => {
    expect(clampPanUnits(5, 24, 16)).toBe(0);
    expect(clampPanUnits(-4, 24, 16)).toBe(-4);
    expect(clampPanUnits(-99, 24, 16)).toBe(-8);
    // When everything fits inside viewport, pan stays strictly 0
    expect(clampPanUnits(-5, 10, 16)).toBe(0);
  });
});
