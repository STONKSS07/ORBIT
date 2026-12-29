import { describe, expect, it } from 'vitest';
import { runIntelligence } from '../src/intelligence';
import type { AppData, Task, Project, Goal, FocusSession } from '../src/data/types';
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

function buildData(overrides: Partial<AppData> = {}): AppData {
  return { ...emptyData(), ...overrides };
}

const TODAY = todayKey();

function daysAgo(n: number): number { return Date.now() - n * 86_400_000; }

describe('QA — Determinismo dos IDs de Insight (generateInsightId)', () => {
  const baseData = buildData({
    tasks: [
      makeTask({ id: 't1', title: 'Tarefa A', projectId: 'p1', dueDate: TODAY, status: 'todo' }),
      makeTask({ id: 't2', title: 'Tarefa B', projectId: 'p1', dueDate: TODAY, status: 'done' }),
    ],
    projects: [makeProject({ id: 'p1', name: 'Projeto X' })],
    goals: [makeGoal({ id: 'g1', title: 'Meta A', target: 100, current: 30, log: [{ at: daysAgo(40), value: 10 }], updatedAt: daysAgo(40) })],
    focusSessions: [
      makeFocusSession({ id: 'f1', taskId: 't1', durationMs: 20 * 60_000 }),
      makeFocusSession({ id: 'f2', taskId: 't2', durationMs: 10 * 60_000 }),
    ],
  });

  it('produz IDs idênticos para os mesmos dados em execuções repetidas', () => {
    const r1 = runIntelligence(baseData);
    const r2 = runIntelligence(baseData);
    const r3 = runIntelligence(baseData);
    const ids1 = (r1.contextual?.insights.map((i) => i.id).sort() ?? []);
    const ids2 = (r2.contextual?.insights.map((i) => i.id).sort() ?? []);
    const ids3 = (r3.contextual?.insights.map((i) => i.id).sort() ?? []);
    expect(ids1).toEqual(ids2);
    expect(ids2).toEqual(ids3);
    if (ids1.length > 0) {
      expect(ids1.every((id) => id.startsWith('ctx_'))).toBe(true);
    }
  });

  it('produz ordenação determinística dos insights', () => {
    const r1 = runIntelligence(baseData);
    const r2 = runIntelligence(baseData);
    expect((r1.contextual?.insights.map((i) => i.level) ?? [])).toEqual(r2.contextual?.insights.map((i) => i.level) ?? []);
  });

  it('produz evidências idênticas entre execuções', () => {
    const r1 = runIntelligence(baseData);
    const r2 = runIntelligence(baseData);
    const i1 = r1.contextual?.insights[0];
    const i2 = r2.contextual?.insights[0];
    if (i1 && i2) {
      expect(JSON.stringify(i1.evidence)).toBe(JSON.stringify(i2.evidence));
      expect(i1.level).toBe(i2.level);
      expect(i1.recommendation).toBe(i2.recommendation);
    }
  });

  it('generateInsightId não utiliza Date.now() nem Math.random()', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(process.cwd(), 'src/intelligence/analyzers/contextual.ts'), 'utf8');
    const fnMatch = src.match(/function generateInsightId[\s\S]*?^  \}/m);
    const fnBody = fnMatch ? fnMatch[0] : src;
    // Apenas o corpo de generateInsightId deve estar livre de Date.now/Math.random.
    // (generatedAt: Date.now() existe em analyzeContextual, mas NÃO faz parte do ID do insight.)
    expect(fnBody).not.toContain('Date.now()');
    expect(fnBody).not.toContain('Math.random()');
    // Confirmar que generateInsightId existe e é usado para os IDs
    expect(src).toContain('generateInsightId(');
    expect(src).toContain('`ctx_${type}_');
  });

  it('altera o ID quando a evidência relevante muda (estagnação resolvida)', () => {
    const dataA = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Estagnada', target: 100, current: 10, log: [{ at: daysAgo(40), value: 10 }], updatedAt: daysAgo(40) })],
    });
    const dataB = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Recuperada', target: 100, current: 50, log: [{ at: Date.now() - 86_400_000, value: 50 }], updatedAt: Date.now() - 86_400_000 })],
    });
    const idsA = (runIntelligence(dataA).contextual?.insights.map((i) => i.id).sort() ?? []);
    const idsB = (runIntelligence(dataB).contextual?.insights.map((i) => i.id).sort() ?? []);
    expect(idsA.length).toBeGreaterThan(0);
    expect(idsB.length).toBe(0);
    expect(idsA).not.toEqual(idsB);
  });

  it('não gera colisões entre tipos de insight diferentes com a mesma evidência', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Meta', target: 100, current: 10, log: [], updatedAt: daysAgo(40) })],
      tasks: [makeTask({ id: 't1', title: 'T', projectId: 'p1', status: 'todo' })],
      projects: [makeProject({ id: 'p1', name: 'P' })],
      focusSessions: [makeFocusSession({ id: 'f1', taskId: 't1' })],
    });
    const result = runIntelligence(data);
    const ids = result.contextual?.insights.map((i) => i.id) ?? [];
    const unique = new Set(ids);
    expect(unique.size).toBe(ids.length);
  });

  it('insight IDs contêm o tipo do insight', () => {
    const result = runIntelligence(baseData);
    const insights = result.contextual?.insights ?? [];
    for (const insight of insights) {
      expect(insight.id).toContain('ctx_' + insight.type);
    }
  });
});
