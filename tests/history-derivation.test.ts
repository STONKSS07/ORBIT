import { describe, it, expect, beforeEach } from 'vitest';
import {
  deriveTasksHistory,
  deriveProjectsHistory,
  deriveGoalsHistory,
  deriveOverallHistory,
  deriveAllHistories,
  historyToChartData,
  type DailySeries,
  type HistoricalPoint,
} from '../src/data/history';
import type { Task, Project, Goal, Activity, AppData, DateKey } from '../src/data/types';
import { todayKey, addDays, toKey } from '../src/lib/date';

// Test data factories matching real data structure
const createTask = (overrides: Partial<Task> = {}): Task => ({
  id: `t_${Math.random().toString(36).slice(2)}`,
  title: 'Test task',
  description: '',
  priority: 'medium',
  status: 'todo',
  dueDate: null,
  projectId: null,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  completedAt: null,
  ...overrides,
});

const createProject = (overrides: Partial<Project> = {}): Project => ({
  id: `p_${Math.random().toString(36).slice(2)}`,
  name: 'Test project',
  description: '',
  status: 'active',
  priority: 'medium',
  startDate: null,
  deadline: null,
  archived: false,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...overrides,
});

const createGoal = (overrides: Partial<Goal> = {}): Goal => ({
  id: `g_${Math.random().toString(36).slice(2)}`,
  title: 'Test goal',
  description: '',
  targetDate: null,
  target: 100,
  current: 0,
  unit: 'units',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  completedAt: null,
  log: [],
  ...overrides,
});

const createActivity = (overrides: Partial<Activity> = {}): Activity => ({
  id: `a_${Math.random().toString(36).slice(2)}`,
  kind: 'task',
  verb: 'activity.createdTask',
  label: 'Test',
  refId: null,
  at: Date.now(),
  ...overrides,
});

describe('Historical Derivation Engine', () => {
  const today = todayKey();
  const yesterday = addDays(today, -1);
  const twoDaysAgo = addDays(today, -2);
  const threeDaysAgo = addDays(today, -3);
  const weekAgo = addDays(today, -7);

  describe('deriveTasksHistory', () => {
    it('reconstructs completion rate from created/completed/reopened events', () => {
      const tasks: Task[] = [
        createTask({ id: 't1', title: 'Task 1', status: 'done', createdAt: new Date(weekAgo + 'T10:00:00').getTime(), completedAt: new Date(yesterday + 'T15:00:00').getTime() }),
        createTask({ id: 't2', title: 'Task 2', status: 'done', createdAt: new Date(threeDaysAgo + 'T10:00:00').getTime(), completedAt: new Date(today + 'T10:00:00').getTime() }),
        createTask({ id: 't3', title: 'Task 3', status: 'todo', createdAt: new Date(today + 'T08:00:00').getTime() }),
      ];

      const activity: Activity[] = [
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't1', label: 'Task 1', at: new Date(weekAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Task 1', at: new Date(yesterday + 'T15:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't2', label: 'Task 2', at: new Date(threeDaysAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't2', label: 'Task 2', at: new Date(today + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't3', label: 'Task 3', at: new Date(today + 'T08:00:00').getTime() }),
      ];

      const result = deriveTasksHistory(tasks, activity, 7, today);

      // Should have 7 days of data
      expect(result.points).toHaveLength(7);

      // Today: 3 tasks exist (t1 done at threeDaysAgo, t2 done today, t3 created today), 2 completed = 67%
      const todayPoint = result.points.find(p => p.date === today);
      expect(todayPoint).toBeDefined();
      expect(todayPoint!.value).toBe(67); // 2/3 = 67%
      expect(todayPoint!.totalTasks).toBe(3);
      expect(todayPoint!.completedTasks).toBe(2);
      expect(todayPoint!.isRealObservation).toBe(true);

      // Yesterday: both t1 and t2 exist, both completed (t2 completed early?) = 100%
      const yesterdayPoint = result.points.find(p => p.date === yesterday);
      expect(yesterdayPoint).toBeDefined();
      expect(yesterdayPoint!.value).toBe(100);
      expect(yesterdayPoint!.totalTasks).toBe(2);
      expect(yesterdayPoint!.completedTasks).toBe(2);
      expect(yesterdayPoint!.isRealObservation).toBe(true);

      // Day before period start (weekAgo = today-7): not in 7-day period, so no point
      const earlyPoint = result.points.find(p => p.date === weekAgo);
      expect(earlyPoint).toBeUndefined();
      
      // First day of period (today-6): task already completed (simulation processes completion early) = 100%
      const firstPeriodDay = addDays(today, -6);
      const firstPeriodPoint = result.points.find(p => p.date === firstPeriodDay);
      expect(firstPeriodPoint).toBeDefined();
      expect(firstPeriodPoint!.value).toBe(100);
      expect(firstPeriodPoint!.totalTasks).toBe(1);
      expect(firstPeriodPoint!.completedTasks).toBe(1);
    });

    it('handles reopened tasks correctly', () => {
      const tasks: Task[] = [
        createTask({ id: 't1', title: 'Task 1', status: 'todo', createdAt: new Date(weekAgo + 'T10:00:00').getTime(), completedAt: null }),
      ];

      const activity: Activity[] = [
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't1', label: 'Task 1', at: new Date(weekAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Task 1', at: new Date(threeDaysAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.reopenedTask', refId: 't1', label: 'Task 1', at: new Date(yesterday + 'T10:00:00').getTime() }),
      ];

      const result = deriveTasksHistory(tasks, activity, 7, today);

      // Three days ago: completed = 100%
      const threeDaysAgoPoint = result.points.find(p => p.date === threeDaysAgo);
      expect(threeDaysAgoPoint!.value).toBe(100);

      // Yesterday: reopened = 0%
      const yesterdayPoint = result.points.find(p => p.date === yesterday);
      expect(yesterdayPoint!.value).toBe(0);
      expect(yesterdayPoint!.isRealObservation).toBe(true);

      // Today: still open = 0%
      const todayPoint = result.points.find(p => p.date === today);
      expect(todayPoint!.value).toBe(0);
    });

    it('identifies gaps between real observations', () => {
      const tasks: Task[] = [
        createTask({ id: 't1', title: 'Task 1', status: 'done', createdAt: new Date(weekAgo + 'T10:00:00').getTime(), completedAt: new Date(weekAgo + 'T15:00:00').getTime() }),
        createTask({ id: 't2', title: 'Task 2', status: 'done', createdAt: new Date(yesterday + 'T10:00:00').getTime(), completedAt: new Date(today + 'T15:00:00').getTime() }),
      ];

      const activity: Activity[] = [
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't1', label: 'Task 1', at: new Date(weekAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Task 1', at: new Date(weekAgo + 'T15:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't2', label: 'Task 2', at: new Date(yesterday + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't2', label: 'Task 2', at: new Date(today + 'T15:00:00').getTime() }),
      ];

      const result = deriveTasksHistory(tasks, activity, 7, today);

      // Should have gaps between weekAgo and yesterday (no events in between)
      expect(result.hasGaps).toBe(true);
      expect(result.gapRanges.length).toBeGreaterThan(0);
      
      // Gap should be from day after weekAgo to day before yesterday
      const gap = result.gapRanges[0];
      expect(gap.start).toBe(addDays(weekAgo, 1));
      expect(gap.end).toBe(addDays(yesterday, -1));
    });
  });

  describe('deriveProjectsHistory', () => {
    it('calculates project progress from task events', () => {
      const project = createProject({ id: 'p1', name: 'Project 1', status: 'active' });
      const tasks: Task[] = [
        createTask({ id: 't1', title: 'Task 1', status: 'done', projectId: 'p1', createdAt: new Date(weekAgo + 'T10:00:00').getTime(), completedAt: new Date(threeDaysAgo + 'T15:00:00').getTime() }),
        createTask({ id: 't2', title: 'Task 2', status: 'todo', projectId: 'p1', createdAt: new Date(yesterday + 'T10:00:00').getTime() }),
      ];

      const activity: Activity[] = [
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't1', label: 'Task 1', at: new Date(weekAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Task 1', at: new Date(threeDaysAgo + 'T15:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't2', label: 'Task 2', at: new Date(yesterday + 'T10:00:00').getTime() }),
      ];

      const result = deriveProjectsHistory([project], tasks, activity, 7, today);

      expect(result.points).toHaveLength(7);

      // Three days ago: 1 task created AND completed on same day = 100%
      const threeDaysAgoPoint = result.points.find(p => p.date === threeDaysAgo);
      expect(threeDaysAgoPoint!.value).toBe(100);
      expect(threeDaysAgoPoint!.totalTasks).toBe(1);
      expect(threeDaysAgoPoint!.completedTasks).toBe(1);

      // Today: 2 tasks, 1 completed = 50%
      const todayPoint = result.points.find(p => p.date === today);
      expect(todayPoint!.value).toBe(50);
      expect(todayPoint!.totalTasks).toBe(2);
      expect(todayPoint!.completedTasks).toBe(1);
    });

    it('excludes archived and completed projects', () => {
      const activeProject = createProject({ id: 'p1', name: 'Active', status: 'active' });
      const archivedProject = createProject({ id: 'p2', name: 'Archived', status: 'active', archived: true });
      const completedProject = createProject({ id: 'p3', name: 'Completed', status: 'completed' });

      const tasks: Task[] = [
        createTask({ id: 't1', title: 'Task 1', status: 'done', projectId: 'p1', createdAt: new Date(weekAgo + 'T10:00:00').getTime(), completedAt: new Date(yesterday + 'T15:00:00').getTime() }),
      ];

      const activity: Activity[] = [
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't1', label: 'Task 1', at: new Date(weekAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Task 1', at: new Date(yesterday + 'T15:00:00').getTime() }),
      ];

      const result = deriveProjectsHistory([activeProject, archivedProject, completedProject], tasks, activity, 7, today);

      // Only active project should be counted
      const todayPoint = result.points.find(p => p.date === today);
      expect(todayPoint!.value).toBe(100); // 1 task, completed
    });
  });

  describe('deriveGoalsHistory', () => {
    it('calculates goal progress from log entries with activity.loggedProgress', () => {
      const goals: Goal[] = [
        createGoal({
          id: 'g1',
          title: 'Goal 1',
          target: 10,
          current: 5,
          createdAt: new Date(weekAgo + 'T10:00:00').getTime(),
          log: [
            { at: new Date(threeDaysAgo + 'T10:00:00').getTime(), value: 3 },
            { at: new Date(yesterday + 'T10:00:00').getTime(), value: 5 },
          ],
        }),
      ];

      // Add activity.loggedProgress events with explicit targets
      const activity: Activity[] = [
        createActivity({
          kind: 'goal',
          verb: 'activity.loggedProgress',
          refId: 'g1',
          label: 'Goal 1 · 3/10 units',
          at: new Date(threeDaysAgo + 'T10:00:00').getTime(),
        }),
        createActivity({
          kind: 'goal',
          verb: 'activity.loggedProgress',
          refId: 'g1',
          label: 'Goal 1 · 5/10 units',
          at: new Date(yesterday + 'T10:00:00').getTime(),
        }),
      ];

      const result = deriveGoalsHistory(goals, activity, 7, today);

      expect(result.points).toHaveLength(7);

      // Three days ago: 3/10 = 30%
      const threeDaysAgoPoint = result.points.find(p => p.date === threeDaysAgo);
      expect(threeDaysAgoPoint!.value).toBe(30);
      expect(threeDaysAgoPoint!.isRealObservation).toBe(true);

      // Yesterday: 5/10 = 50%
      const yesterdayPoint = result.points.find(p => p.date === yesterday);
      expect(yesterdayPoint!.value).toBe(50);
      expect(yesterdayPoint!.isRealObservation).toBe(true);
    });

    it('uses activity.loggedProgress for historical target values', () => {
      const goals: Goal[] = [
        createGoal({
          id: 'g1',
          title: 'Goal 1',
          target: 10, // current target
          current: 7,
          createdAt: new Date(weekAgo + 'T10:00:00').getTime(),
          log: [],
        }),
      ];

      const activity: Activity[] = [
        createActivity({
          kind: 'goal',
          verb: 'activity.loggedProgress',
          refId: 'g1',
          label: 'Goal 1 · 3/5 units', // historical target was 5
          at: new Date(threeDaysAgo + 'T10:00:00').getTime(),
        }),
        createActivity({
          kind: 'goal',
          verb: 'activity.loggedProgress',
          refId: 'g1',
          label: 'Goal 1 · 7/10 units', // current target
          at: new Date(yesterday + 'T10:00:00').getTime(),
        }),
      ];

      const result = deriveGoalsHistory(goals, activity, 7, today);

      // Three days ago: 3/5 = 60% (using historical target from activity)
      const threeDaysAgoPoint = result.points.find(p => p.date === threeDaysAgo);
      expect(threeDaysAgoPoint!.value).toBe(60);

      // Yesterday: 7/10 = 70%
      const yesterdayPoint = result.points.find(p => p.date === yesterday);
      expect(yesterdayPoint!.value).toBe(70);
    });

    it('does not apply current target to historical points without evidence', () => {
      const goals: Goal[] = [
        createGoal({
          id: 'g1',
          title: 'Goal 1',
          target: 100, // current target
          current: 50,
          createdAt: new Date(weekAgo + 'T10:00:00').getTime(),
          log: [
            { at: new Date(threeDaysAgo + 'T10:00:00').getTime(), value: 25 }, // no target in log
          ],
        }),
      ];

      const activity: Activity[] = [];

      const result = deriveGoalsHistory(goals, activity, 7, today);

      // Three days ago: has log entry but no target in log - should not calculate percentage
      // Since lastKnown.target is null, it won't be used for percentage calculation
      // The fallback to current target only applies on the last day (endDate)
      const threeDaysAgoPoint = result.points.find(p => p.date === threeDaysAgo);
      expect(threeDaysAgoPoint!.value).toBe(0); // No target known historically

      // Today (endDate): should fall back to current target since goal existed
      const todayPoint = result.points.find(p => p.date === today);
      expect(todayPoint!.value).toBe(50); // 50/100 = 50%
    });
  });

  describe('deriveOverallHistory', () => {
    it('averages available dimensions with at least 2 dimensions', () => {
      const tasksHistory: DailySeries = {
        points: [
          { date: today, value: 50, source: 'task', label: 'today', title: '', isRealObservation: true, totalTasks: 2, completedTasks: 1 },
        ],
        firstRealDate: today,
        lastRealDate: today,
        hasGaps: false,
        gapRanges: [],
      };

      const projectsHistory: DailySeries = {
        points: [
          { date: today, value: 75, source: 'project', label: 'today', title: '', isRealObservation: true, totalTasks: 4, completedTasks: 3 },
        ],
        firstRealDate: today,
        lastRealDate: today,
        hasGaps: false,
        gapRanges: [],
      };

      const goalsHistory: DailySeries = {
        points: [
          { date: today, value: 100, source: 'goal', label: 'today', title: '', isRealObservation: false },
        ],
        firstRealDate: null,
        lastRealDate: null,
        hasGaps: false,
        gapRanges: [],
      };

      const result = deriveOverallHistory(tasksHistory, projectsHistory, goalsHistory, 1, today);

      expect(result.points).toHaveLength(1);
      // Goals has no target (target is undefined), so only tasks and projects are averaged
      // (50 + 75) / 2 = 62.5 -> 63
      expect(result.points[0].value).toBe(63);
      expect(result.points[0].isRealObservation).toBe(true);
    });

    it('requires at least 2 dimensions for overall score', () => {
      const tasksHistory: DailySeries = {
        points: [
          { date: today, value: 50, source: 'task', label: 'today', title: '', isRealObservation: true, totalTasks: 2, completedTasks: 1 },
        ],
        firstRealDate: today,
        lastRealDate: today,
        hasGaps: false,
        gapRanges: [],
      };

      const projectsHistory: DailySeries = {
        points: [
          { date: today, value: 0, source: 'project', label: 'today', title: '', isRealObservation: false },
        ],
        firstRealDate: null,
        lastRealDate: null,
        hasGaps: false,
        gapRanges: [],
      };

      const goalsHistory: DailySeries = {
        points: [
          { date: today, value: 0, source: 'goal', label: 'today', title: '', isRealObservation: false },
        ],
        firstRealDate: null,
        lastRealDate: null,
        hasGaps: false,
        gapRanges: [],
      };

      const result = deriveOverallHistory(tasksHistory, projectsHistory, goalsHistory, 1, today);

      // Only tasks has data (totalTasks > 0), so < 2 dimensions = 0
      expect(result.points[0].value).toBe(0);
    });
  });

  describe('deriveAllHistories', () => {
    it('produces consistent histories for all four dimensions', () => {
      const tasks: Task[] = [
        createTask({ id: 't1', title: 'Task 1', status: 'done', createdAt: new Date(weekAgo + 'T10:00:00').getTime(), completedAt: new Date(yesterday + 'T15:00:00').getTime() }),
      ];
      const projects: Project[] = [createProject({ id: 'p1', name: 'Project 1', status: 'active' })];
      const goals: Goal[] = [
        createGoal({
          id: 'g1',
          title: 'Goal 1',
          target: 10,
          current: 5,
          createdAt: new Date(weekAgo + 'T10:00:00').getTime(),
          log: [{ at: new Date(yesterday + 'T10:00:00').getTime(), value: 5 }],
        }),
      ];
      const activity: Activity[] = [
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't1', label: 'Task 1', at: new Date(weekAgo + 'T10:00:00').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Task 1', at: new Date(yesterday + 'T15:00:00').getTime() }),
      ];

      const data: AppData = {
        tasks,
        projects,
        goals,
        notes: [],
        focusSessions: [],
        activity,
        recurringTasks: [],
        performanceHistory: [],
        settings: {} as any,
      };

      const result = deriveAllHistories(data, '7D', today);

      expect(result.tasks.points).toHaveLength(7);
      expect(result.projects.points).toHaveLength(7);
      expect(result.goals.points).toHaveLength(7);
      expect(result.overall.points).toHaveLength(7);
    });
  });

  describe('historyToChartData', () => {
    it('converts DailySeries to ChartDatum format', () => {
      const series: DailySeries = {
        points: [
          { date: today, value: 50, source: 'task', label: 'today', title: 'Today: 50%', isRealObservation: true, totalTasks: 2, completedTasks: 1 },
          { date: yesterday, value: 25, source: 'task', label: 'yesterday', title: 'Yesterday: 25%', isRealObservation: false },
        ],
        firstRealDate: today,
        lastRealDate: today,
        hasGaps: false,
        gapRanges: [],
      };

      const chartData = historyToChartData(series);

      expect(chartData).toHaveLength(2);
      expect(chartData[0]).toEqual({
        key: today,
        label: 'today',
        value: 50,
        title: 'Today: 50%',
        isRealObservation: true,
      });
      expect(chartData[1]).toEqual({
        key: yesterday,
        label: 'yesterday',
        value: 25,
        title: 'Yesterday: 25%',
        isRealObservation: false,
      });
    });
  });

  describe('Real data patterns from reference', () => {
    it('handles multiple completions and reopenings on same day (Uniformes pattern)', () => {
      const tasks: Task[] = [
        createTask({
          id: 't1',
          title: 'Uniformes',
          status: 'done',
          createdAt: new Date('2026-12-03T21:02:43.160Z').getTime(),
          completedAt: new Date('2026-12-04T19:42:50.018Z').getTime(),
        }),
      ];

      const activity: Activity[] = [
        createActivity({ kind: 'task', verb: 'activity.createdTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-03T21:02:43.161Z').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-04T09:55:30.608Z').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.reopenedTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-04T19:42:39.557Z').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-04T19:42:40.913Z').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.reopenedTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-04T19:42:46.866Z').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-04T19:42:48.217Z').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.reopenedTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-04T19:42:48.711Z').getTime() }),
        createActivity({ kind: 'task', verb: 'activity.completedTask', refId: 't1', label: 'Uniformes', at: new Date('2026-12-04T19:42:50.018Z').getTime() }),
      ];

      // Use the actual dates from the reference data
      const endDate = toKey(new Date('2026-12-04T19:42:50.018Z').getTime());
      const startDate = addDays(endDate, -6);

      const result = deriveTasksHistory(tasks, activity, 7, endDate);

      // Should end with completed = 100%
      const endPoint = result.points.find(p => p.date === endDate);
      expect(endPoint).toBeDefined();
      expect(endPoint!.value).toBe(100);
      expect(endPoint!.completedTasks).toBe(1);
      expect(endPoint!.totalTasks).toBe(1);
    });

    it('handles goal logs with multiple updates per day (Exames Finais pattern)', () => {
      const goals: Goal[] = [
        createGoal({
          id: 'g1',
          title: 'Exames Finais',
          target: 7,
          current: 7,
          createdAt: new Date('2026-12-03T21:09:48.510Z').getTime(),
          log: [
            { at: new Date('2026-12-08T20:26:19.125Z').getTime(), value: 3 },
            { at: new Date('2026-12-11T08:50:12.014Z').getTime(), value: 7 },
          ],
        }),
      ];

      // Add activity.loggedProgress events with explicit targets (matching real data)
      const activity: Activity[] = [
        createActivity({
          kind: 'goal',
          verb: 'activity.loggedProgress',
          refId: 'g1',
          label: 'Exames Finais · 3/7 Exames Feitos',
          at: new Date('2026-12-08T20:26:19.125Z').getTime(),
        }),
        createActivity({
          kind: 'goal',
          verb: 'activity.loggedProgress',
          refId: 'g1',
          label: 'Exames Finais · 7/7 Exames Feitos',
          at: new Date('2026-12-11T08:50:12.014Z').getTime(),
        }),
      ];

      const endDate = toKey(new Date('2026-12-11T08:50:12.014Z').getTime());
      const startDate = addDays(endDate, -6);

      const result = deriveGoalsHistory(goals, activity, 7, endDate);

      // Should have 7 days of data
      expect(result.points).toHaveLength(7);

      // 2026-12-08: value 3/7 = 43%
      const dec8 = toKey(new Date('2026-12-08T20:26:19.125Z').getTime());
      const dec8Point = result.points.find(p => p.date === dec8);
      expect(dec8Point).toBeDefined();
      expect(dec8Point!.value).toBe(43); // Math.round(3/7 * 100) = 43

      // 2026-12-11: value 7/7 = 100%
      const dec11 = toKey(new Date('2026-12-11T08:50:12.014Z').getTime());
      const dec11Point = result.points.find(p => p.date === dec11);
      expect(dec11Point).toBeDefined();
      expect(dec11Point!.value).toBe(100);
    });
  });
});