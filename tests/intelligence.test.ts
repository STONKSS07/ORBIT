import { describe, expect, it } from 'vitest';
import { runIntelligence, type IntelligenceResult } from '../src/intelligence';
import { buildContext } from '../src/intelligence/context';
import { analyzePriorities } from '../src/intelligence/priorities';
import { detectRisks } from '../src/intelligence/risks';
import { buildRecommendations } from '../src/intelligence/recommendations';
import type { AppData, Priority, Project, Task } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { todayKey } from '../src/lib/date';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't-' + Math.random().toString(36).slice(2),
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
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p-' + Math.random().toString(36).slice(2),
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
  };
}

function buildData(tasks: Task[] = [], projects: Project[] = []): AppData {
  return {
    ...emptyData(),
    tasks,
    projects,
  };
}

const TODAY = todayKey();
const YESTERDAY = (() => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const TOMORROW = (() => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

describe('Intelligence context', () => {
  it('builds context from app data', () => {
    const data = buildData();
    const ctx = buildContext(data);
    expect(ctx.tasks).toEqual([]);
    expect(ctx.projects).toEqual([]);
    expect(ctx.today).toBe(TODAY);
  });
});

describe('Smart priorities analyzer', () => {
  it('returns empty array for no tasks', () => {
    const ctx = buildContext(buildData());
    const result = analyzePriorities(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result).toEqual([]);
  });

  it('excludes done tasks', () => {
    const tasks = [makeTask({ status: 'done', priority: 'high' })];
    const ctx = buildContext(buildData(tasks));
    const result = analyzePriorities(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result).toEqual([]);
  });

  it('scores overdue high-priority task as critical', () => {
    const tasks = [makeTask({ priority: 'high', dueDate: YESTERDAY, status: 'todo' })];
    const ctx = buildContext(buildData(tasks));
    const result = analyzePriorities(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result.length).toBe(1);
    expect(result[0].classification).toBe('critical');
    expect(result[0].score).toBeGreaterThanOrEqual(70);
    expect(result[0].reasons.some((r) => r.includes('Overdue'))).toBe(true);
  });

  it('does not modify original task data', () => {
    const original = makeTask({ priority: 'low', dueDate: TOMORROW });
    const tasks = [original];
    const ctx = buildContext(buildData(tasks));
    analyzePriorities(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(original.priority).toBe('low');
    expect(original.status).toBe('todo');
  });

  it('sorts by score descending', () => {
    const tasks = [
      makeTask({ priority: 'low', dueDate: null }),
      makeTask({ priority: 'high', dueDate: YESTERDAY }),
    ];
    const ctx = buildContext(buildData(tasks));
    const result = analyzePriorities(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result[0].score).toBeGreaterThanOrEqual(result[1].score);
  });

  it('limits results to maxPriorityResults', () => {
    const tasks = Array.from({ length: 30 }, (_, i) => makeTask({ priority: 'high' }));
    const ctx = buildContext(buildData(tasks));
    const result = analyzePriorities(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 5,
      maxRiskResults: 50,
    });
    expect(result.length).toBe(5);
  });
});

describe('Risk detection analyzer', () => {
  it('returns empty array for no risks', () => {
    const ctx = buildContext(buildData());
    const result = detectRisks(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result).toEqual([]);
  });

  it('detects overdue task', () => {
    const tasks = [makeTask({ priority: 'high', dueDate: YESTERDAY })];
    const ctx = buildContext(buildData(tasks));
    const result = detectRisks(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result.length).toBe(1);
    expect(result[0].type).toBe('overdue_task');
    expect(result[0].level).toBe('high');
  });

  it('detects upcoming deadline', () => {
    const tasks = [makeTask({ dueDate: TOMORROW })];
    const ctx = buildContext(buildData(tasks));
    const result = detectRisks(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result.length).toBe(1);
    expect(result[0].type).toBe('upcoming_deadline');
  });

  it('does not flag done tasks as overdue', () => {
    const tasks = [makeTask({ status: 'done', dueDate: YESTERDAY })];
    const ctx = buildContext(buildData(tasks));
    const result = detectRisks(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result).toEqual([]);
  });

  it('flags project inactivity only when project has tasks', () => {
    const oldDate = Date.now() - 20 * 86_400_000;
    const projects = [makeProject({ updatedAt: oldDate })];
    const ctx = buildContext(buildData([], projects));
    const result = detectRisks(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result).toEqual([]); // no tasks, so no inactivity signal
  });

  it('flags project inactivity when project has old tasks', () => {
    const oldDate = Date.now() - 20 * 86_400_000;
    const projects = [makeProject({ updatedAt: oldDate })];
    const tasks = [makeTask({ projectId: projects[0].id, updatedAt: oldDate })];
    const ctx = buildContext(buildData(tasks, projects));
    const result = detectRisks(ctx, {
      upcomingHorizonDays: 7,
      projectInactivityDays: 14,
      maxPriorityResults: 20,
      maxRiskResults: 50,
    });
    expect(result.length).toBe(1);
    expect(result[0].type).toBe('project_inactivity');
  });
});

describe('Recommendations engine', () => {
  it('returns empty array for no data', () => {
    const result = buildRecommendations([], []);
    expect(result).toEqual([]);
  });

  it('creates critical recommendation for critical priorities', () => {
    const priorities = [{ classification: 'critical', score: 80, reasons: ['Overdue'], taskId: 't1', title: 'Task 1', priority: 'high', status: 'todo', dueDate: null, projectId: null, projectName: null }];
    const result = buildRecommendations(priorities, []);
    expect(result.length).toBeGreaterThan(0);
    expect(result.some((r) => r.level === 'critical')).toBe(true);
  });

  it('does not duplicate recommendations', () => {
    const priorities = [{ classification: 'critical', score: 80, reasons: ['Overdue'], taskId: 't1', title: 'Task 1', priority: 'high', status: 'todo', dueDate: null, projectId: null, projectName: null }];
    const risks = [{ type: 'overdue_task', level: 'high', title: 'Overdue', description: 'Overdue', justification: 'Overdue', relatedId: 't1', relatedTitle: 'Task 1', date: null }];
    const result = buildRecommendations(priorities, risks);
    const keys = result.map((r) => `${r.origin}:${r.text}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('Full intelligence engine', () => {
  it('returns deterministic result for same input', () => {
    const tasks = [
      makeTask({ priority: 'high', dueDate: YESTERDAY }),
      makeTask({ priority: 'medium', dueDate: TOMORROW }),
    ];
    const data = buildData(tasks);
    const r1 = runIntelligence(data);
    const r2 = runIntelligence(data);
    expect(r1.priorities.length).toBe(r2.priorities.length);
    expect(r1.risks.length).toBe(r2.risks.length);
    expect(r1.summary.overdueCount).toBe(r2.summary.overdueCount);
    expect(r1.summary.upcomingCount).toBe(r2.summary.upcomingCount);
  });

  it('returns correct summary counts', () => {
    const tasks = [
      makeTask({ priority: 'high', dueDate: YESTERDAY }),
      makeTask({ priority: 'medium', dueDate: TOMORROW }),
    ];
    const data = buildData(tasks);
    const result = runIntelligence(data);
    expect(result.summary.overdueCount).toBe(1);
    expect(result.summary.upcomingCount).toBe(1);
    expect(result.generatedAt).toBeGreaterThan(0);
  });

  it('does not mutate input data', () => {
    const tasks = [makeTask({ priority: 'medium', dueDate: TOMORROW })];
    const data = buildData(tasks);
    const originalTasks = [...data.tasks];
    runIntelligence(data);
    expect(data.tasks).toEqual(originalTasks);
    expect(data.tasks[0].priority).toBe('medium');
  });
});
