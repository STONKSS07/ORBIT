import { describe, expect, it } from 'vitest';
import { runIntelligence } from '../src/intelligence';
import { buildContext } from '../src/intelligence/context';
import { analyzePriorities } from '../src/intelligence/priorities';
import { detectRisks } from '../src/intelligence/risks';
import { buildRecommendations } from '../src/intelligence/recommendations';
import { analyzeGoals } from '../src/intelligence/analyzers/goals';
import { analyzeFocus } from '../src/intelligence/analyzers/focus';
import { analyzeContextual } from '../src/intelligence/analyzers/contextual';
import type { AppData, Project, Task, Goal, FocusSession, RecurringTask } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { todayKey } from '../src/lib/date';

const TODAY = todayKey();
const addDays = (key: string, n: number): string => {
  const d = new Date(key); d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

function makeTask(i: number): Task {
  const statuses: Task['status'][] = ['todo', 'in_progress', 'done'];
  const priorities: Task['priority'][] = ['high', 'medium', 'low'];
  return {
    id: 't-' + i, title: 'Task ' + i, description: 'Desc ' + i,
    priority: priorities[i % 3], status: statuses[i % 3],
    dueDate: i % 3 === 0 ? addDays(TODAY, -1) : i % 3 === 1 ? addDays(TODAY, 7) : null,
    projectId: i % 10 === 0 ? 'p-' + (i % 10) : null,
    createdAt: Date.now(), updatedAt: Date.now(),
    completedAt: statuses[i % 3] === 'done' ? Date.now() : null,
  };
}
function makeProject(i: number): Project {
  return { id: 'p-' + i, name: 'Project ' + i, description: 'Desc ' + i, status: 'active', priority: 'medium', startDate: TODAY, deadline: addDays(TODAY, 30), archived: false, createdAt: Date.now(), updatedAt: Date.now() };
}
function makeGoal(i: number): Goal {
  return { id: 'g-' + i, title: 'Goal ' + i, description: '', targetDate: i % 2 === 0 ? null : addDays(TODAY, 60), target: 100, current: i % 50, unit: 'items', createdAt: Date.now(), updatedAt: Date.now() - (i % 40) * 86_400_000, completedAt: null, log: i % 3 === 0 ? [{ at: Date.now() - 10 * 86_400_000, value: i % 30 }] : [] };
}
function makeFocusSession(i: number): FocusSession {
  return { id: 'f-' + i, mode: 'focus', durationMs: 25 * 60_000, startedAt: Date.now() - (i % 5) * 86_400_000, completedAt: Date.now(), taskId: i % 3 === 0 ? 't-' + (i % 1500) : null };
}
function makeRecurring(i: number): RecurringTask {
  return { id: 'r-' + i, title: 'Recurring ' + i, description: '', priority: 'medium', projectId: i % 5 === 0 ? 'p-' + (i % 5) : null, freq: 'daily', weekDays: [], monthDay: null, startDate: TODAY, endDate: null, status: 'active', createdAt: Date.now(), updatedAt: Date.now(), occurrences: i % 4 === 0 ? { [TODAY]: 'failed' } : {}, completedAt: {} };
}

function buildFullData(): AppData {
  return {
    ...emptyData(),
    tasks: Array.from({ length: 1500 }, (_, i) => makeTask(i)),
    projects: Array.from({ length: 500 }, (_, i) => makeProject(i)),
    goals: Array.from({ length: 300 }, (_, i) => makeGoal(i)),
    focusSessions: Array.from({ length: 1000 }, (_, i) => makeFocusSession(i)),
    recurringTasks: Array.from({ length: 200 }, (_, i) => makeRecurring(i)),
  };
}

const data = buildFullData();

describe('QA — Performance com cenário completo (Fase 2)', () => {
  it('mede cada analisador separadamente com 1500 tarefas, 500 projetos, 300 metas, 1000 sessões', () => {
    const memBefore = process.memoryUsage().heapUsed;

    const t0 = process.hrtime.bigint();
    const ctx = buildContext(data);
    const tCtxMs = Number(process.hrtime.bigint() - t0) / 1_000_000;

    const t1 = process.hrtime.bigint();
    const goalResult = analyzeGoals(ctx);
    const tGoalMs = Number(process.hrtime.bigint() - t1) / 1_000_000;

    const t2 = process.hrtime.bigint();
    const focusResult = analyzeFocus(ctx);
    const tFocusMs = Number(process.hrtime.bigint() - t2) / 1_000_000;

    const t3 = process.hrtime.bigint();
    const priorities = analyzePriorities(ctx, { upcomingHorizonDays: 7, projectInactivityDays: 14, maxPriorityResults: 20, maxRiskResults: 50 });
    const risks = detectRisks(ctx, { upcomingHorizonDays: 7, projectInactivityDays: 14, maxPriorityResults: 20, maxRiskResults: 50 });
    const tCoreMs = Number(process.hrtime.bigint() - t3) / 1_000_000;

    const t4 = process.hrtime.bigint();
    const recommendations = buildRecommendations(priorities, risks, goalResult, focusResult, undefined);
    const tRecMs = Number(process.hrtime.bigint() - t4) / 1_000_000;

    const t5 = process.hrtime.bigint();
    const contextual = analyzeContextual(ctx, goalResult, focusResult, priorities, risks);
    const tCtxModMs = Number(process.hrtime.bigint() - t5) / 1_000_000;

    const t6 = process.hrtime.bigint();
    const full = runIntelligence(data);
    const tFullMs = Number(process.hrtime.bigint() - t6) / 1_000_000;

    const memAfter = process.memoryUsage().heapUsed;
    const memDeltaMB = ((memAfter - memBefore) / 1024 / 1024);

    console.log('\n=== PERFORMANCE CENARIO COMPLETO (1500 tarefas, 500 projetos, 300 metas, 1000 sessoes, 200 recorrencias) ===');
    console.log('  Construcao do contexto:     ' + tCtxMs.toFixed(2) + ' ms');
    console.log('  Goal Intelligence:          ' + tGoalMs.toFixed(2) + ' ms (' + goalResult.summary.totalGoals + ' metas, ' + goalResult.summary.atRiskGoals + ' risco)');
    console.log('  Focus Intelligence:         ' + tFocusMs.toFixed(2) + ' ms (' + focusResult.summary.totalSessions + ' sessoes)');
    console.log('  Prioridades + Riscos (core):' + tCoreMs.toFixed(2) + ' ms (' + priorities.length + ' prioridades, ' + risks.length + ' riscos)');
    console.log('  Recomendacoes:              ' + tRecMs.toFixed(2) + ' ms (' + recommendations.length + ')');
    console.log('  Cross-Module Intelligence:  ' + tCtxModMs.toFixed(2) + ' ms (' + contextual.summary.totalInsights + ' insights)');
    console.log('  Execucao completa:          ' + tFullMs.toFixed(2) + ' ms');
    console.log('  Memoria delta:              ' + memDeltaMB.toFixed(2) + ' MB');
    console.log('  Insights contextuais:       ' + JSON.stringify(contextual.summary.insightsByType));

    expect(tCtxMs).toBeLessThan(100);
    expect(tGoalMs).toBeLessThan(100);
    expect(tFocusMs).toBeLessThan(100);
    expect(tCoreMs).toBeLessThan(100);
    expect(tCtxModMs).toBeLessThan(100);
    expect(tFullMs).toBeLessThan(200);
    expect(memDeltaMB).toBeLessThan(50);
  });

  it('execucao completa eh determinista com dados grandes', () => {
    const r1 = runIntelligence(data);
    const r2 = runIntelligence(data);
    expect(r1.contextual?.insights.map((i) => i.id).sort()).toEqual(r2.contextual?.insights.map((i) => i.id).sort());
    expect(r1.summary.overdueCount).toBe(r2.summary.overdueCount);
  });
});
