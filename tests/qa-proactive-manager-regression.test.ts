import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type Goal } from '../src/data/types';
import { todayKey } from '../src/lib/date';
import { runIntelligence } from '../src/intelligence';
import { ProactiveNotificationManager } from '../src/intelligence/proactive/notification-manager';
import { ProactiveCore } from '../src/intelligence/proactive/rules';
import { createNotification } from '../src/intelligence/proactive/notification-state';
import type { ProactiveContext, ProactiveNotification } from '../src/intelligence/proactive/types';

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: 'g1',
    title: 'Goal at risk',
    description: '',
    targetDate: '2020-01-01',
    target: 100,
    current: 20,
    unit: 'items',
    createdAt: Date.now() - 60 * 86_400_000,
    updatedAt: Date.now() - 60 * 86_400_000,
    completedAt: null,
    log: [],
    ...overrides,
  };
}

function makeContext(profile: 'essential' | 'intelligent' | 'advanced' = 'intelligent'): ProactiveContext {
  const appData = emptyData();
  appData.settings.profile = profile;
  appData.goals = [makeGoal()];
  return {
    today: todayKey(),
    data: {
      tasks: appData.tasks,
      projects: appData.projects,
      goals: appData.goals,
      recurringTasks: appData.recurringTasks,
      focusSessions: appData.focusSessions,
      activity: appData.activity,
    },
    intelligence: runIntelligence(appData),
    profile,
    lastCheck: Date.now(),
  };
}

function makePreviousResolvedNotification(): ProactiveNotification {
  const notification = createNotification({
    category: 'goal',
    origin: 'goal_at_risk',
    level: 'high',
    title: 'Goal at risk',
    description: 'The goal is overdue.',
    justification: 'Regression fixture.',
    related: { tasks: [], projects: [], goals: ['g1'], recurringTasks: [] },
    fingerprint: 'goal:goal_at_risk:g1',
  });
  notification.state = 'resolved';
  return notification;
}

describe('ORBIT AI foundation — proactive regressions', () => {
  beforeEach(() => {
    try { localStorage.removeItem('orbit:proactive:notifications'); } catch {}
  });

  it('reactivates a resolved notification immediately when its condition returns', async () => {
    const manager = new ProactiveNotificationManager();
    const previous = makePreviousResolvedNotification();
    (manager as any).notifications = [previous];

    const result = await manager.evaluate(makeContext('intelligent'));
    const reactivated = manager.getAllNotifications().find(
      (item) => item.fingerprint === previous.fingerprint
    );

    expect(result.stats.created).toBe(1);
    expect(reactivated).toBeDefined();
    expect(reactivated?.id).toBe(previous.id);
    expect(reactivated?.state).toBe('active');

    manager.destroy();
  });

  it('blocks proactive evaluation for Essential at the service boundary', async () => {
    const manager = new ProactiveNotificationManager();
    const result = await manager.evaluate(makeContext('essential'));

    expect(result.notifications).toEqual([]);
    expect(result.stats.created).toBe(0);
    expect(manager.getAllNotifications()).toEqual([]);

    manager.destroy();
  });

  it('shuts down subscriptions and timers when the profile changes to Essential', async () => {
    const appData = emptyData();
    appData.settings.profile = 'intelligent';
    const core = new ProactiveCore();

    await core.initialize(appData);
    expect(core.getStatus().initialized).toBe(true);

    appData.settings.profile = 'essential';
    await core.updateData(appData);

    expect(core.getStatus().initialized).toBe(false);
    expect(core.getStatus().profile).toBeNull();
    core.shutdown();
  });

  it('evaluates a batched event using the latest AppData snapshot', async () => {
    vi.useFakeTimers();

    const latestData = emptyData();
    latestData.settings.profile = 'intelligent';
    const core = new ProactiveCore();
    (core as any).currentData = latestData;
    (core as any).initialized = true;

    let evaluatedData: unknown = null;
    (core as any).runEvaluation = async () => {
      evaluatedData = (core as any).currentData;
    };

    (core as any).handleEvent({
      type: 'batch',
      events: [{ type: 'data_change', action: 'update', entityType: 'goal', entityId: 'g1' }],
    });

    await vi.advanceTimersByTimeAsync(500);

    expect(evaluatedData).toBe(latestData);
    core.shutdown();
  });
});
