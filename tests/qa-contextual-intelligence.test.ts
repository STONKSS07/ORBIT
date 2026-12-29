import { describe, expect, it } from 'vitest';
import { runIntelligence } from '../src/intelligence';
import type { AppData, FocusSession, Task, Project, Goal, RecurringTask } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { todayKey } from '../src/lib/date';

function makeFocusSession(overrides: Partial<FocusSession> = {}): FocusSession {
  return {
    id: 'f-' + Math.random().toString(36).slice(2),
    mode: 'focus',
    durationMs: 25 * 60_000,
    startedAt: Date.now(),
    completedAt: Date.now() + 25 * 60_000,
    taskId: null,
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

function makeRecurring(overrides: Partial<RecurringTask> = {}): RecurringTask {
  return {
    id: 'r-' + Math.random().toString(36).slice(2),
    title: 'Recurring',
    description: '',
    priority: 'medium',
    projectId: null,
    freq: 'daily',
    weekDays: [],
    monthDay: null,
    startDate: todayKey(),
    endDate: null,
    status: 'active',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    occurrences: {},
    completedAt: {},
    ...overrides,
  };
}

function buildData(overrides: Partial<AppData> = {}): AppData {
  return { ...emptyData(), ...overrides };
}

const TODAY = todayKey();
const YESTERDAY = (() => { const d = new Date(TODAY); d.setDate(d.getDate() - 1); return d.toISOString().split('T')[0]; })();

function daysAgo(n: number): number { return Date.now() - n * 86_400_000; }

describe('QA — Cross-Module Intelligence (cinco tipos de insight)', () => {
  it('goal_stagnation gerado quando há estagnação suficiente (>30 dias sem atualização)', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Estagnada', target: 100, current: 10, log: [{ at: daysAgo(40), value: 10 }], updatedAt: daysAgo(40) })],
    });
    const result = runIntelligence(data);
    const stagnation = result.contextual?.insights.filter((i) => i.type === 'goal_stagnation') ?? [];
    expect(stagnation.length).toBeGreaterThan(0);
    expect(stagnation[0].evidence.goalIds).toContain('g1');
  });

  it('goal_stagnation deixa de ser gerado quando a condição é resolvida (atualização recente)', () => {
    const dataA = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Estagnada', target: 100, current: 10, log: [{ at: daysAgo(40), value: 10 }], updatedAt: daysAgo(40) })],
    });
    const dataB = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Recuperada', target: 100, current: 50, log: [{ at: Date.now() - 86_400_000, value: 50 }], updatedAt: Date.now() - 86_400_000 })],
    });
    const stagnationA = runIntelligence(dataA).contextual?.insights.filter((i) => i.type === 'goal_stagnation') ?? [];
    const stagnationB = runIntelligence(dataB).contextual?.insights.filter((i) => i.type === 'goal_stagnation') ?? [];
    expect(stagnationA.length).toBeGreaterThan(0);
    expect(stagnationB.length).toBe(0);
  });

  it('project_task_focus: projeto com tarefas atrasadas + sessões de foco associadas', () => {
    const data = buildData({
      projects: [makeProject({ id: 'p1', name: 'Projeto Atrasado' })],
      tasks: [makeTask({ id: 't1', title: 'Tarefa Atrasada', projectId: 'p1', status: 'todo', dueDate: YESTERDAY })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1', durationMs: 20 * 60_000 })],
    });
    const result = runIntelligence(data);
    const ptf = result.contextual?.insights.filter((i) => i.type === 'project_task_focus') ?? [];
    expect(ptf.length).toBeGreaterThan(0);
    expect(ptf[0].evidence.projectIds).toContain('p1');
    expect(ptf[0].evidence.taskIds).toContain('t1');
    expect(ptf[0].references.projects).toContain('Projeto Atrasado');
  });

  it('task_focus_pending usa ID real da tarefa, nunca o título (3+ sessões em 2 dias)', () => {
    const data = buildData({
      projects: [makeProject({ id: 'p1', name: 'P' }), makeProject({ id: 'p2', name: 'P2' })],
      tasks: [
        makeTask({ id: 't1', title: 'Mesmo Título', projectId: 'p1', status: 'todo' }),
        makeTask({ id: 't2', title: 'Mesmo Título', projectId: 'p2', status: 'done' }),
      ],
      focusSessions: [
        makeFocusSession({ id: 'f1', taskId: 't1', startedAt: daysAgo(0) }),
        makeFocusSession({ id: 'f2', taskId: 't1', startedAt: daysAgo(1) }),
        makeFocusSession({ id: 'f3', taskId: 't1', startedAt: daysAgo(0) }),
      ],
    });
    const result = runIntelligence(data);
    const pending = result.contextual?.insights.filter((i) => i.type === 'task_focus_pending') ?? [];
    const t1Pending = pending.filter((i) => i.evidence.taskIds.includes('t1'));
    expect(t1Pending.length).toBeGreaterThan(0);
    const ids = pending.flatMap((i) => i.evidence.taskIds);
    expect(ids).not.toContain('t2');
  });

  it('task_id inexistente não gera insight falsos', () => {
    const data = buildData({
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 'nao-existe' })],
    });
    const result = runIntelligence(data);
    const pending = result.contextual?.insights.filter((i) => i.type === 'task_focus_pending') ?? [];
    expect(pending.length).toBe(0);
  });

  it('recurring_project_link: recorrência com falhas + projeto com tarefas pendentes', () => {
    const data = buildData({
      projects: [makeProject({ id: 'p1', name: 'Projeto Recorrente' })],
      tasks: [makeTask({ id: 't1', title: 'Tarefa Aberta', projectId: 'p1', status: 'todo' })],
      recurringTasks: [makeRecurring({ id: 'r1', title: 'Rotina Falhante', projectId: 'p1', occurrences: { [TODAY]: 'failed' } })],
    });
    const result = runIntelligence(data);
    const rpl = result.contextual?.insights.filter((i) => i.type === 'recurring_project_link') ?? [];
    expect(rpl.length).toBeGreaterThan(0);
    expect(rpl[0].evidence.recurringTaskIds).toContain('r1');
    expect(rpl[0].evidence.projectIds).toContain('p1');
  });

  it('goal_project_risk permanece indisponível sem relação explícita no schema', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Meta', target: 100, current: 10 })],
      projects: [makeProject({ id: 'p1', name: 'Projeto' })],
    });
    const result = runIntelligence(data);
    const gpr = result.contextual?.insights.filter((i) => i.type === 'goal_project_risk') ?? [];
    expect(gpr.length).toBe(0);
    const goal = data.goals[0];
    expect('projectId' in goal).toBe(false);
  });

  it('matriz dos cinco tipos: 4 implementados + 1 bloqueado (schema sem goal-project link)', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Estagnada', target: 100, current: 10, log: [{ at: daysAgo(40), value: 10 }], updatedAt: daysAgo(40) })],
      projects: [makeProject({ id: 'p1', name: 'P' })],
      tasks: [makeTask({ id: 't1', title: 'Atrasada', projectId: 'p1', status: 'todo', dueDate: YESTERDAY })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1' })],
      recurringTasks: [makeRecurring({ id: 'r1', title: 'Rotina', projectId: 'p1', occurrences: { [TODAY]: 'failed' } })],
    });
    const result = runIntelligence(data);
    const types = result.contextual?.insights.map((i) => i.type) ?? [];
    const present = (t: string) => types.includes(t);

    // goal_stagnation: implementado (independente de goal-project link)
    expect(present('goal_stagnation')).toBe(true);
    // project_task_focus: implementado (tarefa atrasada + foco)
    expect(present('project_task_focus')).toBe(true);
    // recurring_project_link: implementado (relação real recorrência-projeto)
    expect(present('recurring_project_link')).toBe(true);
    // task_focus_pending: NÃO neste cenário (apenas 1 sessão; requer >=3)
    expect(present('task_focus_pending')).toBe(false);
    // goal_project_risk: BLOQUEADO por ausência de relação de dados no schema
    expect(present('goal_project_risk')).toBe(false);
  });

  it('não inventa relações nem sessões: evidências só com IDs reais existentes', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Meta', target: 100, current: 10 })],
      projects: [makeProject({ id: 'p1', name: 'P' })],
      tasks: [makeTask({ id: 't1', title: 'T', projectId: 'p1' })],
      recurringTasks: [makeRecurring({ id: 'r1', title: 'R', projectId: 'p1' })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1' })],
    });
    const result = runIntelligence(data);
    for (const insight of result.contextual?.insights ?? []) {
      for (const id of insight.evidence.goalIds) expect(data.goals.some((g) => g.id === id)).toBe(true);
      for (const id of insight.evidence.projectIds) expect(data.projects.some((p) => p.id === id)).toBe(true);
      for (const id of insight.evidence.taskIds) expect(data.tasks.some((t) => t.id === id)).toBe(true);
      for (const id of insight.evidence.recurringTaskIds) expect(data.recurringTasks.some((r) => r.id === id)).toBe(true);
      for (const id of insight.evidence.focusSessionIds) expect(data.focusSessions.some((s) => s.id === id)).toBe(true);
    }
  });
});
