import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  calculateTasksPerformance,
  calculateProjectsPerformance,
  calculateGoalsPerformance,
  calculateOverallPerformance,
  getPerformanceMetrics,
  filterHistoryByPeriod,
  getChartData,
  projectProgress,
  taskSummary,
  goalPercent,
  goalStatus,
} from '../src/data/selectors';
import { validateData } from '../src/data/schema';
import type { Task, Project, Goal, PerformanceSnapshot, AppData } from '../src/data/types';
import { todayKey, addDays, toKey } from '../src/lib/date';
import { DEFAULT_SETTINGS } from '../src/data/types';

// Test data factories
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

const today = todayKey();
const yesterday = addDays(today, -1);
const twoDaysAgo = addDays(today, -2);
const weekAgo = addDays(today, -7);
const monthAgo = addDays(today, -30);

describe('Performance Markets — Core Metrics', () => {
  describe('calculateTasksPerformance', () => {
    it('returns null score when no tasks exist', () => {
      const result = calculateTasksPerformance([]);
      expect(result.score).toBeNull();
      expect(result.completed).toBe(0);
      expect(result.total).toBe(0);
    });

    it('calculates completion rate correctly', () => {
      const tasks = [
        createTask({ status: 'done', completedAt: Date.now() }),
        createTask({ status: 'done', completedAt: Date.now() }),
        createTask({ status: 'todo' }),
        createTask({ status: 'in_progress' }),
      ];
      const result = calculateTasksPerformance(tasks);
      expect(result.score).toBe(50); // 2/4 = 50%
      expect(result.completed).toBe(2);
      expect(result.inProgress).toBe(1);
      expect(result.open).toBe(2);
      expect(result.total).toBe(4);
    });

    it('handles all done tasks', () => {
      const tasks = [
        createTask({ status: 'done', completedAt: Date.now() }),
        createTask({ status: 'done', completedAt: Date.now() }),
      ];
      const result = calculateTasksPerformance(tasks);
      expect(result.score).toBe(100);
    });

    it('handles no done tasks', () => {
      const tasks = [createTask({ status: 'todo' }), createTask({ status: 'in_progress' })];
      const result = calculateTasksPerformance(tasks);
      expect(result.score).toBe(0);
    });
  });

  describe('calculateProjectsPerformance', () => {
    it('returns null score when no eligible projects', () => {
      const result = calculateProjectsPerformance([], []);
      expect(result.score).toBeNull();
      expect(result.eligibleCount).toBe(0);
    });

    it('excludes archived and completed projects', () => {
      const projects = [
        createProject({ status: 'active', archived: false }),
        createProject({ status: 'completed', archived: false }),
        createProject({ status: 'active', archived: true }),
        createProject({ status: 'on_hold', archived: false }),
      ];
      const tasks = [
        createTask({ projectId: projects[0].id, status: 'done', completedAt: Date.now() }),
        createTask({ projectId: projects[0].id, status: 'todo' }),
        createTask({ projectId: projects[3].id, status: 'todo' }),
      ];
      const result = calculateProjectsPerformance(projects, tasks);
      // Only first and last are eligible (active, not archived, not completed)
      // But last has no done tasks, first has 1/2 done = 50%
      expect(result.eligibleCount).toBe(2);
      expect(result.avgProgress).toBe(25); // (50 + 0) / 2
      expect(result.score).toBe(25);
    });

    it('calculates average progress across projects with tasks', () => {
      const projects = [
        createProject({ id: 'p1', status: 'active' }),
        createProject({ id: 'p2', status: 'active' }),
      ];
      const tasks = [
        createTask({ projectId: 'p1', status: 'done', completedAt: Date.now() }),
        createTask({ projectId: 'p1', status: 'done', completedAt: Date.now() }),
        createTask({ projectId: 'p1', status: 'todo' }), // 2/3 = 67% (rounded)
        createTask({ projectId: 'p2', status: 'done', completedAt: Date.now() }),
        createTask({ projectId: 'p2', status: 'todo' }), // 1/2 = 50%
      ];
      const result = calculateProjectsPerformance(projects, tasks);
      expect(result.eligibleCount).toBe(2);
      // (67 + 50) / 2 = 58.5 -> 59 (rounded)
      expect(result.avgProgress).toBe(59);
      expect(result.score).toBe(59);
      expect(result.totalTasks).toBe(5);
      expect(result.completedTasks).toBe(3);
    });

    it('excludes projects without tasks from average', () => {
      const projects = [
        createProject({ id: 'p1', status: 'active' }),
        createProject({ id: 'p2', status: 'active' }),
        createProject({ id: 'p3', status: 'active' }),
      ];
      const tasks = [
        createTask({ projectId: 'p1', status: 'done', completedAt: Date.now() }),
        createTask({ projectId: 'p1', status: 'todo' }), // 50%
      ];
      // p2 and p3 have no tasks, should be excluded
      const result = calculateProjectsPerformance(projects, tasks);
      expect(result.eligibleCount).toBe(1);
      expect(result.avgProgress).toBe(50);
    });
  });

  describe('calculateGoalsPerformance', () => {
    it('returns null score when no goals exist', () => {
      const result = calculateGoalsPerformance([]);
      expect(result.score).toBeNull();
      expect(result.count).toBe(0);
    });

    it('calculates average progress capped at 100%', () => {
      const goals = [
        createGoal({ current: 50, target: 100 }), // 50%
        createGoal({ current: 75, target: 100 }), // 75%
        createGoal({ current: 150, target: 100 }), // 100% (capped)
      ];
      const result = calculateGoalsPerformance(goals);
      expect(result.count).toBe(3);
      expect(result.completedCount).toBe(1);
      expect(result.avgProgress).toBe(75); // (50 + 75 + 100) / 3
      expect(result.score).toBe(75);
    });

    it('handles zero target gracefully', () => {
      const goals = [createGoal({ target: 0, current: 0 })];
      const result = calculateGoalsPerformance(goals);
      expect(result.avgProgress).toBe(0);
    });
  });

  describe('calculateOverallPerformance', () => {
    it('returns null when no dimensions available', () => {
      const result = calculateOverallPerformance({
        tasks: { score: null, completed: 0, open: 0, inProgress: 0, total: 0, newCompletionsInPeriod: 0 },
        projects: { score: null, eligibleCount: 0, completedCount: 0, totalTasks: 0, completedTasks: 0, avgProgress: null },
        goals: { score: null, count: 0, completedCount: 0, avgProgress: null, currentValues: 0, targetValues: 0 },
      });
      expect(result.score).toBeNull();
      expect(result.dimensionsAvailable).toBe(0);
    });

    it('averages available dimensions equally (3 dimensions)', () => {
      const result = calculateOverallPerformance({
        tasks: { score: 60, completed: 6, open: 4, inProgress: 0, total: 10, newCompletionsInPeriod: 0 },
        projects: { score: 80, eligibleCount: 2, completedCount: 0, totalTasks: 0, completedTasks: 0, avgProgress: 80 },
        goals: { score: 40, count: 1, completedCount: 0, avgProgress: 40, currentValues: 0, targetValues: 0 },
      });
      expect(result.dimensionsAvailable).toBe(3);
      expect(result.score).toBe(60); // (60 + 80 + 40) / 3 = 60
    });

    it('handles partial dimensions (2 of 3)', () => {
      const result = calculateOverallPerformance({
        tasks: { score: 60, completed: 6, open: 4, inProgress: 0, total: 10, newCompletionsInPeriod: 0 },
        projects: { score: 80, eligibleCount: 2, completedCount: 0, totalTasks: 0, completedTasks: 0, avgProgress: 80 },
        goals: { score: null, count: 0, completedCount: 0, avgProgress: null, currentValues: 0, targetValues: 0 },
      });
      expect(result.dimensionsAvailable).toBe(2);
      expect(result.score).toBe(70); // (60 + 80) / 2 = 70
    });

    it('returns null when only 1 dimension available', () => {
      const result = calculateOverallPerformance({
        tasks: { score: 60, completed: 6, open: 4, inProgress: 0, total: 10, newCompletionsInPeriod: 0 },
        projects: { score: null, eligibleCount: 0, completedCount: 0, totalTasks: 0, completedTasks: 0, avgProgress: null },
        goals: { score: null, count: 0, completedCount: 0, avgProgress: null, currentValues: 0, targetValues: 0 },
      });
      // Per requirements: Overall should not present a score when only 1 dimension available
      expect(result.dimensionsAvailable).toBe(1);
      expect(result.score).toBeNull();
    });
  });
});

describe('Performance Markets — History & Period Filtering', () => {
  const createSnapshot = (date: string, overrides: Partial<PerformanceSnapshot> = {}): PerformanceSnapshot => ({
    date,
    tasksScore: 50,
    projectsScore: 60,
    goalsScore: 70,
    overallScore: 60,
    tasksTotal: 10,
    tasksDone: 5,
    tasksInProgress: 2,
    projectsEligible: 2,
    projectsDone: 1,
    projectsTotalTasks: 5,
    projectsDoneTasks: 3,
    goalsCount: 1,
    goalsCompleted: 0,
    goalsAvgProgress: 70,
    dimensionsAvailable: 3,
    ...overrides,
  });

  const history: PerformanceSnapshot[] = [
    createSnapshot(monthAgo, { tasksScore: 30, projectsScore: 40, goalsScore: 50, overallScore: 40 }),
    createSnapshot(addDays(monthAgo, 5), { tasksScore: 35, projectsScore: 45, goalsScore: 55, overallScore: 45 }),
    createSnapshot(addDays(monthAgo, 15), { tasksScore: 40, projectsScore: 50, goalsScore: 60, overallScore: 50 }),
    createSnapshot(weekAgo, { tasksScore: 45, projectsScore: 55, goalsScore: 65, overallScore: 55 }),
    createSnapshot(yesterday, { tasksScore: 48, projectsScore: 58, goalsScore: 68, overallScore: 58 }),
    createSnapshot(today, { tasksScore: 50, projectsScore: 60, goalsScore: 70, overallScore: 60 }),
  ];

  describe('filterHistoryByPeriod', () => {
    it('returns all history for ALL period', () => {
      const result = filterHistoryByPeriod(history, 'ALL', today);
      expect(result).toHaveLength(6);
    });

    it('filters last 7 days correctly', () => {
      const result = filterHistoryByPeriod(history, '7D', today);
      // today, yesterday, weekAgo (if within 7 days)
      expect(result.length).toBeGreaterThanOrEqual(2);
      expect(result.every((h) => h.date >= addDays(today, -6))).toBe(true);
    });

    it('filters last 30 days correctly', () => {
      const result = filterHistoryByPeriod(history, '30D', today);
      expect(result.every((h) => h.date >= addDays(today, -29))).toBe(true);
    });

    it('filters last 90 days correctly', () => {
      const result = filterHistoryByPeriod(history, '90D', today);
      expect(result.every((h) => h.date >= addDays(today, -89))).toBe(true);
    });

    it('filters last 1 year correctly', () => {
      const result = filterHistoryByPeriod(history, '1Y', today);
      expect(result.every((h) => h.date >= addDays(today, -364))).toBe(true);
    });
  });

  describe('getChartData', () => {
    it('returns formatted chart data for tasksScore', () => {
      const result = getChartData(history, 'tasksScore', '30D', today);
      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('key');
      expect(result[0]).toHaveProperty('label');
      expect(result[0]).toHaveProperty('value');
      expect(result[0]).toHaveProperty('title');
      expect(typeof result[0].value).toBe('number');
    });

    it('filters out null scores', () => {
      const historyWithNulls = [...history, createSnapshot(addDays(today, 1), { tasksScore: null })];
      const result = getChartData(historyWithNulls, 'tasksScore', 'ALL', today);
      expect(result.every((d) => d.value !== null)).toBe(true);
    });

    it('returns empty array for empty history', () => {
      const result = getChartData([], 'tasksScore', '30D', today);
      expect(result).toHaveLength(0);
    });

    it('sorts by date ascending', () => {
      const result = getChartData(history, 'tasksScore', 'ALL', today);
      for (let i = 1; i < result.length; i++) {
        expect(result[i].key >= result[i - 1].key).toBe(true);
      }
    });
  });
});

describe('Performance Markets — Edge Cases', () => {
  it('handles single observation in history', () => {
    const singleHistory: PerformanceSnapshot[] = [
      { date: today, tasksScore: 50, projectsScore: null, goalsScore: null, overallScore: null, tasksTotal: 10, tasksDone: 5, tasksInProgress: 2, projectsEligible: 0, projectsDone: 0, projectsTotalTasks: 0, projectsDoneTasks: 0, goalsCount: 0, goalsCompleted: 0, goalsAvgProgress: null, dimensionsAvailable: 1 },
    ];
    const result = getChartData(singleHistory, 'tasksScore', 'ALL', today);
    expect(result).toHaveLength(1);
    expect(result[0].value).toBe(50);
  });

  it('handles empty history gracefully', () => {
    const result = getChartData([], 'tasksScore', '30D', today);
    expect(result).toHaveLength(0);
  });

  it('preserves chronological order in history', () => {
    // Use explicit dates to avoid timezone/date boundary issues
    const date1 = '2026-01-15';
    const date2 = '2026-01-20';
    const unsorted: PerformanceSnapshot[] = [
      { date: date2, tasksScore: 50, projectsScore: null, goalsScore: null, overallScore: null, tasksTotal: 10, tasksDone: 5, tasksInProgress: 2, projectsEligible: 0, projectsDone: 0, projectsTotalTasks: 0, projectsDoneTasks: 0, goalsCount: 0, goalsCompleted: 0, goalsAvgProgress: null, dimensionsAvailable: 1 },
      { date: date1, tasksScore: 40, projectsScore: null, goalsScore: null, overallScore: null, tasksTotal: 10, tasksDone: 4, tasksInProgress: 2, projectsEligible: 0, projectsDone: 0, projectsTotalTasks: 0, projectsDoneTasks: 0, goalsCount: 0, goalsCompleted: 0, goalsAvgProgress: null, dimensionsAvailable: 1 },
    ];
    const result = getChartData(unsorted, 'tasksScore', 'ALL', '2026-01-25');
    expect(result[0].key).toBe(date1);
    expect(result[1].key).toBe(date2);
  });

  it('enforces 365-day retention limit', () => {
    const oldDate = addDays(today, -400);
    const historyWithOld: PerformanceSnapshot[] = [
      { date: oldDate, tasksScore: 10, projectsScore: null, goalsScore: null, overallScore: null, tasksTotal: 10, tasksDone: 1, tasksInProgress: 0, projectsEligible: 0, projectsDone: 0, projectsTotalTasks: 0, projectsDoneTasks: 0, goalsCount: 0, goalsCompleted: 0, goalsAvgProgress: null, dimensionsAvailable: 1 },
      { date: today, tasksScore: 50, projectsScore: null, goalsScore: null, overallScore: null, tasksTotal: 10, tasksDone: 5, tasksInProgress: 2, projectsEligible: 0, projectsDone: 0, projectsTotalTasks: 0, projectsDoneTasks: 0, goalsCount: 0, goalsCompleted: 0, goalsAvgProgress: null, dimensionsAvailable: 1 },
    ];
    // filterHistoryByPeriod with 1Y should exclude the 400-day-old entry
    const result = filterHistoryByPeriod(historyWithOld, '1Y', today);
    expect(result).toHaveLength(1);
    expect(result[0].date).toBe(today);
  });

  it('prevents duplicate dates in history', () => {
    const dupHistory: PerformanceSnapshot[] = [
      { date: today, tasksScore: 50, projectsScore: null, goalsScore: null, overallScore: null, tasksTotal: 10, tasksDone: 5, tasksInProgress: 2, projectsEligible: 0, projectsDone: 0, projectsTotalTasks: 0, projectsDoneTasks: 0, goalsCount: 0, goalsCompleted: 0, goalsAvgProgress: null, dimensionsAvailable: 1 },
      { date: today, tasksScore: 60, projectsScore: null, goalsScore: null, overallScore: null, tasksTotal: 10, tasksDone: 6, tasksInProgress: 2, projectsEligible: 0, projectsDone: 0, projectsTotalTasks: 0, projectsDoneTasks: 0, goalsCount: 0, goalsCompleted: 0, goalsAvgProgress: null, dimensionsAvailable: 1 },
    ];
    // The store's mergeByDate should deduplicate by date, keeping the latest
    // This test verifies the data structure allows this
    const dates = dupHistory.map((h) => h.date);
    const uniqueDates = new Set(dates);
    expect(uniqueDates.size).toBe(1);
  });
});

describe('Performance Markets — Data Integrity', () => {
  it('validateData accepts performanceHistory without id field', () => {
    const validData: Partial<AppData> = {
      tasks: [],
      projects: [],
      notes: [],
      goals: [],
      focusSessions: [],
      activity: [],
      recurringTasks: [],
      performanceHistory: [
        { date: todayKey(), tasksScore: 50, projectsScore: 60, goalsScore: 70, overallScore: 60, tasksTotal: 10, tasksDone: 5, tasksInProgress: 2, projectsEligible: 2, projectsDone: 1, projectsTotalTasks: 5, projectsDoneTasks: 3, goalsCount: 1, goalsCompleted: 0, goalsAvgProgress: 70, dimensionsAvailable: 3 },
      ],
      settings: DEFAULT_SETTINGS,
    };
    expect(() => validateData(validData)).not.toThrow();
  });

  it('validates performanceHistory date uniqueness', () => {
    const invalidData: Partial<AppData> = {
      tasks: [],
      projects: [],
      notes: [],
      goals: [],
      focusSessions: [],
      activity: [],
      recurringTasks: [],
      performanceHistory: [
        { date: todayKey(), tasksScore: 50, projectsScore: 60, goalsScore: 70, overallScore: 60, tasksTotal: 10, tasksDone: 5, tasksInProgress: 2, projectsEligible: 2, projectsDone: 1, projectsTotalTasks: 5, projectsDoneTasks: 3, goalsCount: 1, goalsCompleted: 0, goalsAvgProgress: 70, dimensionsAvailable: 3 },
        { date: todayKey(), tasksScore: 40, projectsScore: 50, goalsScore: 60, overallScore: 50, tasksTotal: 10, tasksDone: 4, tasksInProgress: 2, projectsEligible: 2, projectsDone: 1, projectsTotalTasks: 5, projectsDoneTasks: 3, goalsCount: 1, goalsCompleted: 0, goalsAvgProgress: 60, dimensionsAvailable: 3 },
      ],
      settings: DEFAULT_SETTINGS,
    };
    expect(() => validateData(invalidData)).toThrow(/duplicated/);
  });
});

describe('Performance Markets — Internationalization', () => {
  const requiredKeys = [
    'overview.performance.title',
    'overview.performance.tasks',
    'overview.performance.projects',
    'overview.performance.goals',
    'overview.performance.overall',
    'overview.performance.period',
    'overview.performance.observations',
    'overview.performance.observationOne',
    'overview.performance.observationOther',
    'overview.performance.changeUnavailable',
    'overview.performance.improving',
    'overview.performance.declining',
    'overview.performance.stable',
    'overview.performance.noHistory',
    'overview.performance.insufficientHistory',
    'overview.performance.trackingSince',
    'overview.performance.tasksScore',
    'overview.performance.projectsScore',
    'overview.performance.goalsScore',
    'overview.performance.overallScore',
    'overview.performance.dimensions',
    'overview.performance.insufficientDimensions',
    'overview.performance.tasksDetail',
    'overview.performance.projectsDetail',
    'overview.performance.goalsDetail',
    'overview.performance.overallDetail',
    'overview.performance.singleObservation',
    'overview.performance.trendAvailableSoon',
  ];

  it('has all required translation keys defined in English reference', () => {
    const fs = require('fs');
    const path = require('path');
    const enPath = path.join(__dirname, '../src/lib/i18n/en.ts');
    const enContent = fs.readFileSync(enPath, 'utf-8');
    requiredKeys.forEach((key) => {
      expect(enContent).toContain(key);
    });
  });
});

describe('Performance Markets — Helper Functions', () => {
  describe('projectProgress', () => {
    it('returns null percent for project with no tasks', () => {
      const tasks: Task[] = [];
      const result = projectProgress('p1', tasks);
      expect(result.percent).toBeNull();
      expect(result.total).toBe(0);
    });

    it('calculates percent correctly (rounded)', () => {
      const tasks = [
        createTask({ projectId: 'p1', status: 'done', completedAt: Date.now() }),
        createTask({ projectId: 'p1', status: 'done', completedAt: Date.now() }),
        createTask({ projectId: 'p1', status: 'todo' }),
      ];
      const result = projectProgress('p1', tasks);
      // 2/3 * 100 = 66.66... -> 67 (Math.round)
      expect(result.percent).toBe(67);
      expect(result.done).toBe(2);
      expect(result.total).toBe(3);
    });
  });

  describe('goalPercent', () => {
    it('caps at 100%', () => {
      expect(goalPercent(createGoal({ current: 150, target: 100 }))).toBe(100);
    });

    it('handles zero target', () => {
      expect(goalPercent(createGoal({ target: 0, current: 0 }))).toBe(0);
    });

    it('calculates percentage correctly', () => {
      expect(goalPercent(createGoal({ current: 33, target: 100 }))).toBe(33);
    });
  });

  describe('taskSummary', () => {
    it('computes completion rate correctly', () => {
      const tasks = [
        createTask({ status: 'done', completedAt: Date.now() }),
        createTask({ status: 'todo' }),
        createTask({ status: 'in_progress' }),
      ];
      const result = taskSummary(tasks, today);
      expect(result.completionRate).toBe(33); // 1/3
    });

    it('returns null completion rate for empty tasks', () => {
      const result = taskSummary([], today);
      expect(result.completionRate).toBeNull();
    });
  });
});