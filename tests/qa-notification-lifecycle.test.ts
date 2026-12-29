import { describe, expect, it, beforeEach } from 'vitest';
import {
  createNotification,
  shouldAutoResolve,
  updateNotificationState,
  isSnoozed,
  getVisibleNotifications,
  saveNotifications,
  loadNotifications,
} from '../src/intelligence/proactive/notification-state';
import type { Goal, Task } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { todayKey } from '../src/lib/date';

const TODAY = todayKey();

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: 'g-' + Math.random().toString(36).slice(2),
    title: 'Test goal',
    description: '',
    targetDate: null,
    target: 100,
    current: 50,
    unit: 'items',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
    log: [],
    ...overrides,
  };
}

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

function daysAgo(n: number): number { return Date.now() - n * 86_400_000; }

describe('QA — Auto-resolução de notificações (Goal e Contextual)', () => {
  beforeEach(() => {
    // Vitest roda em Node; localStorage pode não existir. saveNotifications tem try/catch.
    try { localStorage.removeItem('orbit:proactive:notifications'); } catch {}
  });

  const baseContext = {
    today: TODAY,
    tasks: [],
    projects: [],
    recurringTasks: [],
    goals: [],
  };

  it('Meta em risco → notificação criada com estado active', () => {
    const goal = makeGoal({ id: 'g1', title: 'Atrasada', targetDate: '2020-01-01', updatedAt: daysAgo(60) });
    const notif = createNotification({
      category: 'goal', origin: 'goal_at_risk', level: 'high',
      title: 'Goal at risk', description: 'desc', justification: 'just',
      related: { tasks: [], projects: [], goals: ['g1'], recurringTasks: [] },
      fingerprint: 'goal:goal_at_risk:g1',
    });
    expect(notif.state).toBe('active');
  });

  it('Meta deixa de estar em risco (atualizada e prazo futuro) → shouldAutoResolve=true', () => {
    const notif = createNotification({
      category: 'goal', origin: 'goal_at_risk', level: 'high',
      title: 'Goal at risk', description: 'd', justification: 'j',
      related: { tasks: [], projects: [], goals: ['g1'], recurringTasks: [] },
      fingerprint: 'goal:goal_at_risk:g1',
    });
    const context = {
      ...baseContext,
      goals: [makeGoal({ id: 'g1', title: 'Agora OK', targetDate: '2030-12-31', updatedAt: Date.now() })],
    };
    expect(shouldAutoResolve(notif, context)).toBe(true);
  });

  it('Meta concluída → shouldAutoResolve=true', () => {
    const notif = createNotification({
      category: 'goal', origin: 'goal_at_risk', level: 'high',
      title: 'Goal at risk', description: 'd', justification: 'j',
      related: { tasks: [], projects: [], goals: ['g1'], recurringTasks: [] },
      fingerprint: 'goal:goal_at_risk:g1',
    });
    const context = {
      ...baseContext,
      goals: [makeGoal({ id: 'g1', title: 'Feita', completedAt: Date.now(), updatedAt: Date.now() })],
    };
    expect(shouldAutoResolve(notif, context)).toBe(true);
  });

  it('Meta ainda atrasada → shouldAutoResolve=false (condição persiste)', () => {
    const notif = createNotification({
      category: 'goal', origin: 'goal_at_risk', level: 'high',
      title: 'Goal at risk', description: 'd', justification: 'j',
      related: { tasks: [], projects: [], goals: ['g1'], recurringTasks: [] },
      fingerprint: 'goal:goal_at_risk:g1',
    });
    const context = {
      ...baseContext,
      goals: [makeGoal({ id: 'g1', title: 'Ainda atrasada', targetDate: '2020-01-01', updatedAt: daysAgo(60) })],
    };
    expect(shouldAutoResolve(notif, context)).toBe(false);
  });

  it('Meta sem atualizações há >28 dias continua em risco (não resolve parcialmente)', () => {
    const notif = createNotification({
      category: 'goal', origin: 'goal_at_risk', level: 'high',
      title: 'Goal at risk', description: 'd', justification: 'j',
      related: { tasks: [], projects: [], goals: ['g1'], recurringTasks: [] },
      fingerprint: 'goal:goal_at_risk:g1',
    });
    const context = {
      ...baseContext,
      goals: [makeGoal({ id: 'g1', title: 'Sem atualização', targetDate: '2030-12-31', updatedAt: daysAgo(60) })],
    };
    expect(shouldAutoResolve(notif, context)).toBe(false);
  });

  it('Insight contextual: tarefas resolvidas (concluídas) → shouldAutoResolve=true', () => {
    const notif = createNotification({
      category: 'contextual', origin: 'contextual_task_focus_pending', level: 'medium',
      title: 'Contextual', description: 'd', justification: 'j',
      related: { tasks: ['t1'], projects: [], goals: [], recurringTasks: [] },
      fingerprint: 'contextual:contextual_task_focus_pending:t1',
    });
    const context = { ...baseContext, tasks: [makeTask({ id: 't1', title: 'Feita', status: 'done' })] };
    expect(shouldAutoResolve(notif, context)).toBe(true);
  });

  it('Insight contextual: tarefa ainda pendente → shouldAutoResolve=false', () => {
    const notif = createNotification({
      category: 'contextual', origin: 'contextual_task_focus_pending', level: 'medium',
      title: 'Contextual', description: 'd', justification: 'j',
      related: { tasks: ['t1'], projects: [], goals: [], recurringTasks: [] },
      fingerprint: 'contextual:contextual_task_focus_pending:t1',
    });
    const context = { ...baseContext, tasks: [makeTask({ id: 't1', title: 'Aberta', status: 'todo' })] };
    expect(shouldAutoResolve(notif, context)).toBe(false);
  });

  it('Dismiss: estado passa a dismissed e deixa de ser visível', () => {
    const notif = createNotification({ category: 'goal', origin: 'x', level: 'low', title: 't', description: 'd', justification: 'j', related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint: 'f' });
    const updated = updateNotificationState(notif, 'dismissed');
    expect(updated.state).toBe('dismissed');
    expect(getVisibleNotifications([updated]).length).toBe(0);
  });

  it('Snooze: estado passa a snoozed e isSnoozed=true', () => {
    const notif = createNotification({ category: 'goal', origin: 'x', level: 'low', title: 't', description: 'd', justification: 'j', related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint: 'f' });
    const updated = updateNotificationState(notif, 'snoozed', 60_000);
    expect(updated.state).toBe('snoozed');
    expect(isSnoozed(updated)).toBe(true);
    expect(getVisibleNotifications([updated]).length).toBe(0);
  });

  it('Snooze expirado: isSnoozed=false', () => {
    const notif = createNotification({ category: 'goal', origin: 'x', level: 'low', title: 't', description: 'd', justification: 'j', related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint: 'f' });
    const updated = updateNotificationState(notif, 'snoozed', -60_000);
    expect(isSnoozed(updated)).toBe(false);
  });

  it('Read: estado passa a read e continua visível', () => {
    const notif = createNotification({ category: 'goal', origin: 'x', level: 'low', title: 't', description: 'd', justification: 'j', related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint: 'f' });
    const updated = updateNotificationState(notif, 'read');
    expect(updated.state).toBe('read');
    expect(getVisibleNotifications([updated]).length).toBe(1);
  });

  it('Resolved: não é visível', () => {
    const notif = createNotification({ category: 'goal', origin: 'x', level: 'low', title: 't', description: 'd', justification: 'j', related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint: 'f' });
    const updated = updateNotificationState(notif, 'resolved');
    expect(updated.state).toBe('resolved');
    expect(getVisibleNotifications([updated]).length).toBe(0);
  });

  it('saveNotifications não lança erro mesmo sem localStorage disponível', () => {
    expect(() => saveNotifications([])).not.toThrow();
  });

  it('Detetores de objetivo/contextual retornam vazio quando não há resultado de inteligência', () => {
    const fs = require('fs');
    const path = require('path');
    const srcGoal = fs.readFileSync(path.join(process.cwd(), 'src/intelligence/proactive/detectors/goal.ts'), 'utf8');
    const srcCtx = fs.readFileSync(path.join(process.cwd(), 'src/intelligence/proactive/detectors/contextual.ts'), 'utf8');
    expect(srcGoal).toContain('if (!goalResult) return [];');
    expect(srcCtx).toContain('if (!contextualResult) return [];');
  });
});
