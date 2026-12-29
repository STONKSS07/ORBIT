import { describe, expect, it } from 'vitest';
import { runIntelligence } from '../src/intelligence';
import { buildContext } from '../src/intelligence/context';
import { analyzeGoals } from '../src/intelligence/analyzers/goals';
import type { AppData, Goal, Task } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { todayKey, addDays } from '../src/lib/date';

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

function buildData(overrides: Partial<AppData> = {}): AppData {
  return { ...emptyData(), ...overrides };
}

const TODAY = todayKey();
const PAST = (() => { const d = new Date(TODAY); d.setDate(d.getDate() - 40); return d.toISOString().split('T')[0]; })();
const FUTURE = (() => { const d = new Date(TODAY); d.setDate(d.getDate() + 5); return d.toISOString().split('T')[0]; })();

function daysAgo(n: number): number { return Date.now() - n * 86_400_000; }

describe('QA — Goal Intelligence (dados artificiais)', () => {
  it('meta com progresso: calcula percentagem e daysUntilTarget', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Ler livros', target: 12, current: 6, targetDate: FUTURE })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    const g = result.analyses[0];
    expect(g.progressPercent).toBe(50);
    expect(g.daysUntilTarget).toBe(5);
    expect(g.isOverdue).toBe(false);
    expect(g.isCompleted).toBe(false);
  });

  it('meta sem progresso registado: current=0, progressPercent=0, sem atualizações', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Vazia', target: 100, current: 0, log: [], updatedAt: daysAgo(100) })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    const g = result.analyses[0];
    expect(g.progressPercent).toBe(0);
    expect(g.hasRecentUpdates).toBe(false);
    expect(g.evidence.some((e) => e.includes('No updates for'))).toBe(true);
  });

  it('meta com prazo próximo: daysUntilTarget pequeno e positivo', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Urgente', target: 10, current: 5, targetDate: FUTURE })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    expect(result.analyses[0].daysUntilTarget).toBe(5);
  });

  it('meta atrasada: targetDate no passado e não concluída → isOverdue=true', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Atrasada', target: 10, current: 2, targetDate: PAST })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    expect(result.analyses[0].isOverdue).toBe(true);
    expect(result.analyses[0].isAtRisk).toBe(true);
  });

  it('meta concluída: isCompleted=true, não conta como ativo nem em risco', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Feita', target: 10, current: 10, completedAt: Date.now(), log: [{ at: Date.now(), value: 10 }] })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    expect(result.analyses[0].isCompleted).toBe(true);
    expect(result.summary.completedGoals).toBe(1);
    expect(result.summary.activeGoals).toBe(0);
    expect(result.summary.atRiskGoals).toBe(0);
  });

  it('meta sem prazo: hasTargetDate=false, daysUntilTarget=null', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Sem prazo', target: 10, current: 5, targetDate: null })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    expect(result.analyses[0].hasTargetDate).toBe(false);
    expect(result.analyses[0].daysUntilTarget).toBeNull();
  });

  it('meta sem log e atualização antiga: diasSinceLastUpdate preenchido, hasRecentUpdates=false', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Sem histórico', target: 100, current: 0, log: [], updatedAt: daysAgo(100) })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    expect(result.analyses[0].daysSinceLastUpdate).toBeGreaterThan(30);
    expect(result.analyses[0].hasRecentUpdates).toBe(false);
  });

  it('meta criada há 40 dias e com prazo em 20 dias: deteta progresso abaixo do ritmo esperado', () => {
    const createdAt = new Date(addDays(TODAY, -40)).getTime();
    const data = buildData({
      goals: [makeGoal({
        id: 'g-pace',
        title: 'Ritmo abaixo do esperado',
        target: 100,
        current: 20,
        createdAt,
        targetDate: addDays(TODAY, 20),
        log: [
          { at: daysAgo(35), value: 5 },
          { at: daysAgo(25), value: 10 },
          { at: daysAgo(15), value: 20 },
        ],
      })],
    });

    const result = analyzeGoals(buildContext(data));
    expect(result.analyses[0].isOnTrack).toBe(false);
    expect(result.analyses[0].isAtRisk).toBe(true);
  });

  it('meta com três ou mais entradas de progresso: progresso calculado', () => {
    const now = Date.now();
    const data = buildData({
      goals: [makeGoal({
        id: 'g1', title: 'Três entradas', target: 100, current: 50,
        targetDate: FUTURE,
        log: [
          { at: now - 20 * 86_400_000, value: 10 },
          { at: now - 10 * 86_400_000, value: 30 },
          { at: now - 2 * 86_400_000, value: 50 },
        ],
        updatedAt: now - 2 * 86_400_000,
      })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    expect(result.analyses[0].progressPercent).toBe(50);
  });

  it('meta com última atualização recente: hasRecentUpdates=true', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Recente', target: 100, current: 50, log: [{ at: Date.now() - 86_400_000, value: 50 }], updatedAt: Date.now() - 86_400_000 })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    expect(result.analyses[0].hasRecentUpdates).toBe(true);
  });

  it('meta sem atualização durante vários períodos: não é abandono automático (isCompleted=false)', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Estagnada', target: 100, current: 50, log: [{ at: daysAgo(60), value: 50 }], updatedAt: daysAgo(60) })],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    const g = result.analyses[0];
    expect(g.daysSinceLastUpdate).toBeGreaterThan(30);
    expect(g.hasRecentUpdates).toBe(false);
    expect(g.isCompleted).toBe(false);
    expect(g.recommendation).toContain('No recent progress updates');
  });

  it('meta com dados incompletos: não gera exceção', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Incompleta', target: 0, current: 0, log: [], targetDate: null })],
    });
    const ctx = buildContext(data);
    expect(() => analyzeGoals(ctx)).not.toThrow();
    const g = analyzeGoals(ctx).analyses[0];
    expect(g.progressPercent).toBe(0);
  });

  it('goal_stagnation funciona independentemente da relação meta-projeto (sem projectId em Goal)', () => {
    const data = buildData({
      goals: [makeGoal({ id: 'g1', title: 'Estagnada', target: 100, current: 10, log: [{ at: daysAgo(40), value: 10 }], updatedAt: daysAgo(40), targetDate: FUTURE })],
      tasks: [],
      projects: [],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    const g = result.analyses[0];
    expect(g.daysSinceLastUpdate).toBeGreaterThan(30);
    expect(g.isAtRisk).toBe(true);
    expect('projectId' in g).toBe(false);
  });

  it('confiança das conclusões: isAtRisk reflete múltiplas condições', () => {
    const data = buildData({
      goals: [
        makeGoal({ id: 'g1', title: 'Atrasada', target: 10, current: 1, targetDate: PAST }),
        makeGoal({ id: 'g2', title: 'Estagnada', target: 100, current: 10, log: [{ at: daysAgo(40), value: 10 }], updatedAt: daysAgo(40) }),
        makeGoal({ id: 'g3', title: 'Saudável', target: 100, current: 80, log: [{ at: Date.now() - 86_400_000, value: 80 }], targetDate: FUTURE }),
      ],
    });
    const ctx = buildContext(data);
    const result = analyzeGoals(ctx);
    const byTitle = Object.fromEntries(result.analyses.map((a) => [a.goalTitle, a]));
    expect(byTitle['Atrasada'].isAtRisk).toBe(true);
    expect(byTitle['Estagnada'].isAtRisk).toBe(true);
    expect(byTitle['Saudável'].isAtRisk).toBe(false);
  });
});
