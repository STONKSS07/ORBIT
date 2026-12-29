// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Unit Tests
// Covers initialization, events, debounce, deduplication,
// dismissal, snooze, persistence, auto-resolution, and immutability.
// ─────────────────────────────────────────────────────────────

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ProactiveCore } from '../src/intelligence/proactive/rules';
import { proactiveManager } from '../src/intelligence/proactive/notification-manager';
import { proactiveEvents, emitTaskCompleted, emitRecurrenceChanged } from '../src/intelligence/proactive/events';
import { detectDeadlineAlerts } from '../src/intelligence/proactive/detectors/deadline';
import { detectOverdueAlerts } from '../src/intelligence/proactive/detectors/overdue';
import { detectRecurringAlerts } from '../src/intelligence/proactive/detectors/recurring';
import { detectProjectAlerts } from '../src/intelligence/proactive/detectors/project';
import { detectWorkloadAlerts } from '../src/intelligence/proactive/detectors/workload';
import { buildContext } from '../src/intelligence/context';
import { runIntelligence } from '../src/intelligence/engine';
import type { AppData, Task, Project } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { todayKey, addDays } from '../src/lib/date';

// ───── Helpers ─────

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

// Build a config for detectors
const DETECTOR_CONFIG = {
  upcomingHorizonDays: 7,
  projectInactivityDays: 14,
  maxPriorityResults: 20,
  maxRiskResults: 50,
  debounceMs: 500,
  dedupWindowDays: 1,
  workloadThreshold: 5,
};

// ───── Before/After ─────

beforeEach(() => {
  proactiveManager.clear();
  proactiveEvents.clear();
});

afterEach(() => {
  proactiveManager.clear();
  proactiveEvents.clear();
  vi.useRealTimers();
});

// ───── Tests ─────

describe('Proactive Core - Initialization', () => {
  it('initializes and runs intelligence for intelligent profile', async () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    await core.initialize(data);
    expect(core.getStatus().initialized).toBe(true);
    expect(core.getStatus().profile).toBe('intelligent');
  });

  it('does not initialize for essential profile', async () => {
    const data = buildData();
    data.settings.profile = 'essential';
    const core = new ProactiveCore();
    await core.initialize(data);
    expect(core.getStatus().initialized).toBe(false);
    expect(core.getStatus().profile).toBe('essential');
  });

  it('shuts down cleanly', async () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    await core.initialize(data);
    expect(core.getStatus().initialized).toBe(true);
    core.shutdown();
    expect(core.getStatus().initialized).toBe(false);
  });

  it('updates data without re-initializing', async () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    await core.initialize(data);
    expect(core.getStatus().initialized).toBe(true);

    const newData = buildData([makeTask({ dueDate: YESTERDAY })]);
    newData.settings.profile = 'intelligent';
    await core.updateData(newData);
    expect(core.getStatus().profile).toBe('intelligent');
  });
});

describe('Proactive Core - Events', () => {
  it('handles task_completed event without crashing', async () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    await core.initialize(data);

    const task = makeTask({ dueDate: YESTERDAY, status: 'todo' });
    data.tasks.push(task);

    // Should not throw
    emitTaskCompleted(task.id);
  });

  it('handles recurrence_changed event without crashing', async () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    await core.initialize(data);

    // Should not throw
    emitRecurrenceChanged('rt-1', TODAY, 'failed');
  });

  it('handles data_change event without crashing', async () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    await core.initialize(data);

    // Should not throw
    proactiveEvents.emit({ type: 'data_change', action: 'update', entityType: 'task', entityId: 't1' });
  });

  it('handles app_focus event without crashing', async () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    await core.initialize(data);

    // Should not throw
    proactiveEvents.emit({ type: 'app_focus' });
  });
});

describe('Proactive Core - Debounce and Batching', () => {
  it('debounces rapid scheduleEvaluation calls - only one timer active', () => {
    const data = buildData();
    data.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    (core as any).currentData = data;
    (core as any).initialized = true;

    // Call scheduleEvaluation multiple times rapidly
    (core as any).scheduleEvaluation();
    const timerId1 = (core as any).evaluationTimeout;
    expect(timerId1).toBeDefined();

    (core as any).scheduleEvaluation();
    const timerId2 = (core as any).evaluationTimeout;
    expect(timerId2).toBeDefined();
    expect(timerId2).not.toBe(timerId1); // New timer replaces old

    (core as any).scheduleEvaluation();
    const timerId3 = (core as any).evaluationTimeout;
    expect(timerId3).toBeDefined();
    expect(timerId3).not.toBe(timerId2); // New timer replaces old again

    // Clean up
    globalThis.clearTimeout(timerId3);
    (core as any).evaluationTimeout = null;
  });
});

describe('Deadline Detection', () => {
  it('detects upcoming deadline', () => {
    const tasks = [makeTask({ priority: 'high', dueDate: TOMORROW, status: 'todo' })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifications = detectDeadlineAlerts(
      {
        today: TODAY,
        data: {
          tasks,
          projects: [],
          goals: [],
          recurringTasks: [],
          focusSessions: [],
          activity: [],
        },
        intelligence: result,
        profile: 'intelligent',
        lastCheck: Date.now(),
      },
      DETECTOR_CONFIG,
      []
    );

    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications[0].category).toBe('deadline');
  });

  it('does not flag overdue tasks as upcoming', () => {
    const tasks = [makeTask({ dueDate: YESTERDAY, status: 'todo' })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifications = detectDeadlineAlerts(
      {
        today: TODAY,
        data: {
          tasks,
          projects: [],
          goals: [],
          recurringTasks: [],
          focusSessions: [],
          activity: [],
        },
        intelligence: result,
        profile: 'intelligent',
        lastCheck: Date.now(),
      },
      DETECTOR_CONFIG,
      []
    );

    expect(notifications.length).toBe(0);
  });
});

describe('Overdue Detection', () => {
  it('detects overdue tasks', () => {
    const tasks = [makeTask({ dueDate: YESTERDAY, status: 'todo' })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifications = detectOverdueAlerts(
      {
        today: TODAY,
        data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] },
        intelligence: result,
        profile: 'intelligent',
        lastCheck: Date.now(),
      },
      DETECTOR_CONFIG,
      []
    );

    expect(notifications.length).toBe(1);
    expect(notifications[0].category).toBe('overdue');
  });

  it('does not flag done tasks as overdue', () => {
    const tasks = [makeTask({ dueDate: YESTERDAY, status: 'done' })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifications = detectOverdueAlerts(
      {
        today: TODAY,
        data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] },
        intelligence: result,
        profile: 'intelligent',
        lastCheck: Date.now(),
      },
      DETECTOR_CONFIG,
      []
    );

    expect(notifications.length).toBe(0);
  });
});

describe('Deduplication', () => {
  it('does not create duplicate notifications for same fingerprint', () => {
    const tasks = [makeTask({ dueDate: YESTERDAY, status: 'todo' })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const n1 = detectOverdueAlerts(
      { today: TODAY, data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );
    expect(n1.length).toBe(1);

    // Second call with same data should deduplicate
    const n2 = detectOverdueAlerts(
      { today: TODAY, data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      n1
    );
    expect(n2.length).toBe(0);
  });

  it('creates deterministic fingerprints', () => {
    const tasks = [makeTask({ id: 'task-1', dueDate: YESTERDAY, status: 'todo' })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const n1 = detectOverdueAlerts(
      { today: TODAY, data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );
    const n2 = detectOverdueAlerts(
      { today: TODAY, data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    if (n1.length > 0 && n2.length > 0) {
      expect(n1[0].fingerprint).toBe(n2[0].fingerprint);
    }
  });
});

describe('Dismissal and Snooze', () => {
  it('dismisses a notification', () => {
    proactiveManager.clear();

    // Manually add a notification to the manager
    const notif = {
      id: 'notif-test-1',
      category: 'overdue',
      origin: 'deadline_overdue',
      level: 'high' as const,
      title: 'Overdue task',
      description: 'Task is overdue',
      justification: 'Past deadline',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: 'active' as const,
      snoozedUntil: null,
      related: { tasks: ['t-1'], projects: [], goals: [], recurringTasks: [] },
      fingerprint: 'overdue:deadline_overdue:t-1',
    };

    // Directly add to manager's internal state
    (proactiveManager as any).notifications = [notif];

    const dismissed = proactiveManager.dismiss('notif-test-1');
    expect(dismissed).toBe(true);
    const all = proactiveManager.getAllNotifications();
    expect(all.find((n) => n.id === 'notif-test-1')?.state).toBe('dismissed');
  });

  it('dismissing nonexistent id returns false', () => {
    proactiveManager.clear();
    const result = proactiveManager.dismiss('nonexistent-id');
    expect(result).toBe(false);
  });

  it('snoozes a notification', () => {
    proactiveManager.clear();

    const notif = {
      id: 'notif-test-2',
      category: 'overdue',
      origin: 'deadline_overdue',
      level: 'high' as const,
      title: 'Overdue task',
      description: 'Task is overdue',
      justification: 'Past deadline',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: 'active' as const,
      snoozedUntil: null,
      related: { tasks: ['t-1'], projects: [], goals: [], recurringTasks: [] },
      fingerprint: 'overdue:deadline_overdue:t-1',
    };

    (proactiveManager as any).notifications = [notif];

    const snoozed = proactiveManager.snooze('notif-test-2', 60 * 60 * 1000);
    expect(snoozed).toBe(true);
    const all = proactiveManager.getAllNotifications();
    expect(all.find((n) => n.id === 'notif-test-2')?.state).toBe('snoozed');
  });

  it('snoozing nonexistent id returns false', () => {
    proactiveManager.clear();
    const result = proactiveManager.snooze('nonexistent-id', 60000);
    expect(result).toBe(false);
  });
});

describe('Immutability', () => {
  it('does not modify original task data during analysis', () => {
    const original = makeTask({ priority: 'low', dueDate: TOMORROW, status: 'todo' });
    const data = buildData([original]);
    const originalSnapshot = JSON.stringify(original);

    runIntelligence(data);
    const context = buildContext(data);
    detectDeadlineAlerts(
      { today: TODAY, data: { tasks: data.tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: runIntelligence(data), profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(JSON.stringify(data.tasks[0])).toBe(originalSnapshot);
  });
});

describe('Auto-resolution', () => {
  it('resolves overdue alert when task is completed', () => {
    proactiveManager.clear();
    const task = makeTask({ dueDate: YESTERDAY, status: 'todo' });
    const data = buildData([task]);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectOverdueAlerts(
      { today: TODAY, data: { tasks: [task], projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    if (notifs.length > 0) {
      // Mark task as done
      task.status = 'done';

      const resolved = detectOverdueAlerts(
        { today: TODAY, data: { tasks: [task], projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: runIntelligence(data), profile: 'intelligent', lastCheck: Date.now() },
        DETECTOR_CONFIG,
        notifs
      );

      expect(resolved.length).toBe(0);
    }
  });
});

describe('Recurring Task Detection', () => {
  it('detects failed recurring task occurrences', () => {
    const rt = {
      id: 'rt-1',
      title: 'Daily study',
      description: '',
      priority: 'medium',
      projectId: null,
      freq: 'daily',
      weekDays: [1, 2, 3, 4, 5],
      monthDay: null,
      startDate: YESTERDAY,
      endDate: null,
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      occurrences: { [YESTERDAY]: 'failed', [addDays(YESTERDAY, -1)]: 'failed' },
      completedAt: {},
    };

    const data = buildData([], []);
    data.recurringTasks = [rt];
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectRecurringAlerts(
      { today: TODAY, data: { tasks: [], projects: [], goals: [], recurringTasks: data.recurringTasks, focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBe(1);
    expect(notifs[0].category).toBe('recurring');
    expect(notifs[0].related.recurringTasks).toContain('rt-1');
  });

  it('does not alert for paused recurring tasks', () => {
    const rt = {
      id: 'rt-2',
      title: 'Daily study',
      description: '',
      priority: 'medium',
      projectId: null,
      freq: 'daily',
      weekDays: [1, 2, 3, 4, 5],
      monthDay: null,
      startDate: YESTERDAY,
      endDate: null,
      status: 'paused',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      occurrences: { [YESTERDAY]: 'failed' },
      completedAt: {},
    };

    const data = buildData([], []);
    data.recurringTasks = [rt];
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectRecurringAlerts(
      { today: TODAY, data: { tasks: [], projects: [], goals: [], recurringTasks: data.recurringTasks, focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBe(0);
  });
});

describe('Project Detection', () => {
  it('detects project with overdue tasks', () => {
    const project = makeProject();
    const tasks = [makeTask({ projectId: project.id, dueDate: YESTERDAY, status: 'todo', priority: 'high' })];
    const data = buildData(tasks, [project]);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectProjectAlerts(
      { today: TODAY, data: { tasks, projects: [project], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBeGreaterThan(0);
    expect(notifs[0].category).toBe('project');
    expect(notifs[0].related.projects).toContain(project.id);
  });

  it('does not flag completed project', () => {
    const project = makeProject({ status: 'completed' });
    const data = buildData([], [project]);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectProjectAlerts(
      { today: TODAY, data: { tasks: [], projects: [project], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBe(0);
  });
});

describe('Workload Detection', () => {
  it('detects workload concentration above threshold', () => {
    const tasks = Array.from({ length: 6 }, (_, i) => makeTask({ id: `t-${i}`, dueDate: TOMORROW, status: 'todo' }));
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectWorkloadAlerts(
      { today: TODAY, data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBeGreaterThan(0);
    expect(notifs[0].category).toBe('workload');
  });

  it('does not alert when below threshold', () => {
    const tasks = [makeTask({ dueDate: TOMORROW, status: 'todo' })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectWorkloadAlerts(
      { today: TODAY, data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBe(0);
  });
});

describe('Correlation between tasks and projects', () => {
  it('correlates overdue tasks with their project', () => {
    const project = makeProject({ name: 'Website redesign' });
    const tasks = [
      makeTask({ id: 't-1', title: 'Design mockup', projectId: project.id, dueDate: YESTERDAY, status: 'todo', priority: 'high' }),
      makeTask({ id: 't-2', title: 'Write copy', projectId: project.id, dueDate: YESTERDAY, status: 'todo', priority: 'medium' }),
    ];
    const data = buildData(tasks, [project]);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectOverdueAlerts(
      { today: TODAY, data: { tasks, projects: [project], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBe(1);
    expect(notifs[0].category).toBe('overdue');
    expect(notifs[0].related.tasks).toHaveLength(2);
    expect(notifs[0].related.projects).toContain(project.id);
    expect(notifs[0].title).toContain('Website redesign');
  });
});

describe('Empty data handling', () => {
  it('returns no notifications for empty data', () => {
    const data = buildData();
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectDeadlineAlerts(
      { today: TODAY, data: { tasks: [], projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBe(0);
  });

  it('returns no notifications for only done tasks', () => {
    const tasks = [makeTask({ status: 'done', dueDate: YESTERDAY })];
    const data = buildData(tasks);
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectDeadlineAlerts(
      { today: TODAY, data: { tasks, projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );

    expect(notifs.length).toBe(0);
  });
});

describe('Full lifecycle', () => {
  it('handles create -> dismiss -> reappear cycle', () => {
    proactiveManager.clear();
    const task = makeTask({ dueDate: YESTERDAY, status: 'todo' });
    const data = buildData([task]);
    const context = buildContext(data);
    const result = runIntelligence(data);

    // Create
    const n1 = detectOverdueAlerts(
      { today: TODAY, data: { tasks: [task], projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );
    expect(n1.length).toBe(1);

    // Dismiss - add to manager first, then dismiss
    if (n1.length > 0) {
      // Add notification to manager state
      (proactiveManager as any).notifications = [n1[0]];
      proactiveManager.dismiss(n1[0].id);
      const all = proactiveManager.getAllNotifications();
      const dismissedNotif = all.find((n) => n.id === n1[0].id);
      expect(dismissedNotif?.state).toBe('dismissed');

      // Re-evaluate with same data - should not recreate because dismissed
      const allNotifs = proactiveManager.getAllNotifications();
      const n2 = detectOverdueAlerts(
        { today: TODAY, data: { tasks: [task], projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: runIntelligence(data), profile: 'intelligent', lastCheck: Date.now() },
        DETECTOR_CONFIG,
        allNotifs
      );
      expect(n2.length).toBe(0);
    }
  });

  it('handles genuinely new situation after dismissal', () => {
    proactiveManager.clear();
    const task1 = makeTask({ id: 't-1', dueDate: YESTERDAY, status: 'todo' });
    const task2 = makeTask({ id: 't-2', dueDate: YESTERDAY, status: 'todo' });

    // First alert for task1
    const data1 = buildData([task1]);
    const result1 = runIntelligence(data1);
    const n1 = detectOverdueAlerts(
      { today: TODAY, data: { tasks: [task1], projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result1, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      []
    );
    expect(n1.length).toBe(1);
    if (n1.length > 0) {
      (proactiveManager as any).notifications = [n1[0]];
      proactiveManager.dismiss(n1[0].id);
    }

    // New situation: task2 added (different fingerprint)
    const data2 = buildData([task1, task2]);
    const result2 = runIntelligence(data2);
    const n2 = detectOverdueAlerts(
      { today: TODAY, data: { tasks: [task1, task2], projects: [], goals: [], recurringTasks: [], focusSessions: [], activity: [] }, intelligence: result2, profile: 'intelligent', lastCheck: Date.now() },
      DETECTOR_CONFIG,
      proactiveManager.getAllNotifications()
    );
    expect(n2.length).toBe(1); // Only task2 is new
    expect(n2[0].related.tasks).toContain('t-2');
  });
});
