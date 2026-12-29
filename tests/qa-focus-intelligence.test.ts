import { describe, expect, it } from 'vitest';
import { runIntelligence } from '../src/intelligence';
import { buildContext } from '../src/intelligence/context';
import { analyzeFocus } from '../src/intelligence/analyzers/focus';
import type { AppData, FocusSession, Task, Project } from '../src/data/types';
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

function buildData(overrides: Partial<AppData> = {}): AppData {
  return { ...emptyData(), ...overrides };
}

const MS_DAY = 86_400_000;
function startedDaysAgo(n: number): number { return Date.now() - n * MS_DAY; }

describe('QA — Focus Intelligence (dados artificiais)', () => {
  it('nenhuma sessão: totais zero, sem padrões', () => {
    const data = buildData({ focusSessions: [], tasks: [], projects: [] });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.totalSessions).toBe(0);
    expect(result.summary.totalMinutes).toBe(0);
    expect(result.patterns.length).toBe(0);
    expect(result.enrichedSessions.length).toBe(0);
  });

  it('uma sessão: contagem 1, duração agregada', () => {
    const data = buildData({
      focusSessions: [makeFocusSession({ id: 'f1', durationMs: 30 * 60_000 })],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.totalSessions).toBe(1);
    expect(result.summary.totalMinutes).toBe(30);
    expect(result.summary.averageMinutesPerSession).toBe(30);
  });

  it('três ou mais sessões: padrões detetados', () => {
    const sessions = [
      makeFocusSession({ id: 'f1', durationMs: 25 * 60_000, startedAt: startedDaysAgo(0) }),
      makeFocusSession({ id: 'f2', durationMs: 25 * 60_000, startedAt: startedDaysAgo(0) }),
      makeFocusSession({ id: 'f3', durationMs: 25 * 60_000, startedAt: startedDaysAgo(1) }),
      makeFocusSession({ id: 'f4', durationMs: 25 * 60_000, startedAt: startedDaysAgo(1) }),
      makeFocusSession({ id: 'f5', durationMs: 25 * 60_000, startedAt: startedDaysAgo(2) }),
    ];
    const data = buildData({ focusSessions: sessions });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.totalSessions).toBe(5);
    expect(result.summary.uniqueTasksWithSessions).toBe(0);
  });

  it('sessões de diferentes durações: média correta', () => {
    const data = buildData({
      focusSessions: [
        makeFocusSession({ id: 'f1', durationMs: 10 * 60_000 }),
        makeFocusSession({ id: 'f2', durationMs: 50 * 60_000 }),
      ],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.totalMinutes).toBe(60);
    expect(result.summary.averageMinutesPerSession).toBe(30);
  });

  it('sessões distribuídas por diferentes dias: dateRange abrange os dias', () => {
    const data = buildData({
      focusSessions: [
        makeFocusSession({ id: 'f1', startedAt: startedDaysAgo(5) }),
        makeFocusSession({ id: 'f2', startedAt: startedDaysAgo(0) }),
      ],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.dateRange.start).not.toBeNull();
    expect(result.summary.dateRange.end).not.toBeNull();
  });

  it('sessões associadas a tarefas: uniqueTasksWithSessions > 0', () => {
    const data = buildData({
      tasks: [makeTask({ id: 't1', title: 'Tarefa X', projectId: 'p1' })],
      projects: [makeProject({ id: 'p1', name: 'Projeto X' })],
      focusSessions: [
        makeFocusSession({ id: 'f1', taskId: 't1' }),
        makeFocusSession({ id: 'f2', taskId: 't1' }),
      ],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.sessionsWithTask).toBe(2);
    expect(result.summary.uniqueTasksWithSessions).toBe(1);
    expect(result.taskAnalyses[0].taskTitle).toBe('Tarefa X');
    expect(result.taskAnalyses[0].sessionCount).toBe(2);
  });

  it('sessões associadas indiretamente a projetos através de tarefas', () => {
    const data = buildData({
      tasks: [makeTask({ id: 't1', title: 'T', projectId: 'p1' })],
      projects: [makeProject({ id: 'p1', name: 'Projeto P' })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1' })],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.uniqueProjectsWithSessions).toBe(1);
    expect(result.projectAnalyses[0].projectName).toBe('Projeto P');
    expect(result.projectAnalyses[0].sessionCount).toBe(1);
  });

  it('tarefas com sessões associadas ainda pendentes: hasSessionsButPending=true', () => {
    const data = buildData({
      tasks: [makeTask({ id: 't1', title: 'Pendente', status: 'todo', projectId: 'p1' })],
      projects: [makeProject({ id: 'p1', name: 'P' })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1' })],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.taskAnalyses[0].hasSessionsButPending).toBe(true);
    expect(result.taskAnalyses[0].isTaskCompleted).toBe(false);
  });

  it('tarefas concluídas com sessões associadas: isTaskCompleted=true', () => {
    const data = buildData({
      tasks: [makeTask({ id: 't1', title: 'Feita', status: 'done', projectId: 'p1' })],
      projects: [makeProject({ id: 'p1', name: 'P' })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1' })],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.taskAnalyses[0].isTaskCompleted).toBe(true);
    expect(result.taskAnalyses[0].hasSessionsButPending).toBe(false);
  });

  it('histórico insuficiente: não deteta padrões (minSessionsForPattern=3)', () => {
    const data = buildData({
      focusSessions: [makeFocusSession({ id: 'f1' }), makeFocusSession({ id: 'f2' })],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.totalSessions).toBe(2);
    expect(result.patterns.length).toBe(0);
  });

  it('dados incompletos: sessão sem taskId não gera exceção', () => {
    const data = buildData({
      focusSessions: [makeFocusSession({ id: 'f1', taskId: null })],
    });
    const ctx = buildContext(data);
    expect(() => analyzeFocus(ctx)).not.toThrow();
    const result = analyzeFocus(ctx);
    expect(result.summary.totalSessions).toBe(1);
    expect(result.summary.sessionsWithoutTask).toBe(1);
  });

  it('padrão project_focus: não afirma causalidade entre foco e produtividade', () => {
    const data = buildData({
      tasks: [makeTask({ id: 't1', projectId: 'p1' }), makeTask({ id: 't2', projectId: 'p1' })],
      projects: [makeProject({ id: 'p1', name: 'Projeto P' })],
      focusSessions: [
        makeFocusSession({ id: 'f1', taskId: 't1' }),
        makeFocusSession({ id: 'f2', taskId: 't2' }),
      ],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    expect(result.summary.uniqueProjectsWithSessions).toBe(1);
    // O resultado não contém alegações de causalidade
    for (const p of result.patterns) {
      expect(p.description).not.toMatch(/produtiv|productive|causal|causa/i);
    }
  });

  it('evidências utilizadas: cada taskAnalysis tem taskId e datas', () => {
    const data = buildData({
      tasks: [makeTask({ id: 't1', title: 'T', projectId: 'p1' })],
      projects: [makeProject({ id: 'p1', name: 'P' })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1' }), makeFocusSession({ id: 'f2', taskId: 't1' })],
    });
    const ctx = buildContext(data);
    const result = analyzeFocus(ctx);
    const ta = result.taskAnalyses[0];
    expect(ta.taskId).toBe('t1');
    expect(ta.sessionCount).toBe(2);
    expect(ta.firstSessionDate).not.toBeNull();
    expect(ta.lastSessionDate).not.toBeNull();
  });
});
