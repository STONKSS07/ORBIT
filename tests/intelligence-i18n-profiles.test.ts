import { afterEach, describe, expect, it } from 'vitest';
import { runIntelligence } from '../src/intelligence';
import { hasProfileCapability } from '../src/intelligence/capabilities';
import { getVisibleNav } from '../src/components/nav';
import {
  detectDeadlineAlerts,
  detectOverdueAlerts,
  detectProjectAlerts,
  detectGoalAlerts,
  detectWorkloadAlerts,
  detectContextualAlerts,
  detectRecurringAlerts,
  resolveNotificationCopy,
  createNotification,
  type ProactiveContext,
  type ProactiveConfig,
  type ProactiveNotification,
} from '../src/intelligence/proactive';
import { emptyData, type AppData, type FocusSession, type Goal, type Project, type RecurringTask, type Task } from '../src/data/types';
import { addDays, relativeDue, todayKey } from '../src/lib/date';
import { setLang, t } from '../src/lib/i18n';

const TODAY = todayKey();
const MS_DAY = 86_400_000;

function makeTask(o: Partial<Task> = {}): Task {
  return {
    id: 't-' + Math.random().toString(36).slice(2),
    title: 'Tarefa Real',
    description: '',
    priority: 'medium',
    status: 'todo',
    dueDate: null,
    projectId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
    ...o,
  };
}

function makeProject(o: Partial<Project> = {}): Project {
  return {
    id: 'p-' + Math.random().toString(36).slice(2),
    name: 'Projeto Real',
    description: '',
    status: 'active',
    priority: 'high',
    startDate: addDays(TODAY, -30),
    deadline: addDays(TODAY, 2),
    archived: false,
    createdAt: Date.now() - 30 * MS_DAY,
    updatedAt: Date.now() - 20 * MS_DAY,
    ...o,
  };
}

function makeGoal(o: Partial<Goal> = {}): Goal {
  return {
    id: 'g-' + Math.random().toString(36).slice(2),
    title: 'Objetivo Real',
    description: '',
    targetDate: null,
    target: 100,
    current: 20,
    unit: 'aulas',
    createdAt: Date.now() - 40 * MS_DAY,
    updatedAt: Date.now() - 40 * MS_DAY,
    completedAt: null,
    log: [],
    ...o,
  };
}

function makeSession(dayOffset: number, taskId: string | null = null, minutes = 25): FocusSession {
  const startedAt = Date.now() - dayOffset * MS_DAY;
  return {
    id: `fs-${dayOffset}-${Math.random().toString(36).slice(2)}`,
    mode: 'focus',
    durationMs: minutes * 60_000,
    startedAt,
    completedAt: startedAt + minutes * 60_000,
    taskId,
  };
}

function makeRecurring(o: Partial<RecurringTask> = {}): RecurringTask {
  return {
    id: 'rt-' + Math.random().toString(36).slice(2),
    title: 'Revisão Semanal Real',
    description: '',
    priority: 'medium',
    projectId: null,
    freq: 'daily',
    weekDays: [],
    monthDay: null,
    startDate: addDays(TODAY, -10),
    endDate: null,
    status: 'active',
    createdAt: Date.now() - 10 * MS_DAY,
    updatedAt: Date.now(),
    occurrences: {},
    completedAt: {},
    ...o,
  };
}

function buildRichData(): AppData {
  const pActive = makeProject({ id: 'p-active', name: 'Plataforma Orbital', deadline: addDays(TODAY, 2), updatedAt: Date.now() });
  const pInactive = makeProject({ id: 'p-inactive', name: 'Arquivo Antigo', deadline: null, updatedAt: Date.now() - 35 * MS_DAY });

  const tasks: Task[] = [
    makeTask({ id: 't-overdue', title: 'Deploy Gateway', priority: 'high', status: 'in_progress', dueDate: addDays(TODAY, -3), projectId: pActive.id }),
    makeTask({ id: 't-soon', title: 'Preparar Slides', priority: 'medium', status: 'todo', dueDate: addDays(TODAY, 1), projectId: pActive.id }),
    makeTask({ id: 't-inactive', title: 'Limpar Docs', priority: 'low', status: 'todo', dueDate: null, projectId: pInactive.id, updatedAt: Date.now() - 35 * MS_DAY }),
    ...Array.from({ length: 5 }, (_, i) => makeTask({ id: `t-wl-${i}`, title: `Carga ${i + 1}`, priority: 'medium', status: 'todo', dueDate: addDays(TODAY, 2) })),
  ];

  const goals: Goal[] = [
    makeGoal({ id: 'g-done', title: 'Concluir Fase Alpha', current: 100, target: 100, unit: '%', completedAt: Date.now() - 2 * MS_DAY }),
    makeGoal({ id: 'g-overdue', title: 'Lançar Beta Pública', current: 40, target: 100, unit: 'tarefas', targetDate: addDays(TODAY, -5), updatedAt: Date.now() - 1 * MS_DAY, log: [{ at: Date.now() - 1 * MS_DAY, value: 40 }] }),
    makeGoal({ id: 'g-pace', title: 'Estudar TypeScript', current: 15, target: 100, unit: 'h', targetDate: addDays(TODAY, 20), createdAt: new Date(addDays(TODAY, -40)).getTime(), updatedAt: Date.now() - 2 * MS_DAY, log: [
      { at: Date.now() - 30 * MS_DAY, value: 5 },
      { at: Date.now() - 15 * MS_DAY, value: 10 },
      { at: Date.now() - 2 * MS_DAY, value: 15 },
    ] }),
    makeGoal({ id: 'g-stale', title: 'Escrever Manual', current: 10, target: 50, unit: 'págs', targetDate: null, updatedAt: Date.now() - 45 * MS_DAY, log: [{ at: Date.now() - 45 * MS_DAY, value: 10 }] }),
  ];

  // Focus sessions that trigger temporal_concentration AND task_persistence
  const focusSessions: FocusSession[] = [
    makeSession(0, 't-overdue', 30),
    makeSession(0, 't-overdue', 30),
    makeSession(0, 't-overdue', 30),
    makeSession(0, 't-soon', 25),
    makeSession(1, 't-overdue', 25),
    makeSession(2, 't-overdue', 25),
    makeSession(3, 't-soon', 25),
  ];

  const recurringTasks: RecurringTask[] = [
    makeRecurring({
      id: 'rt-1',
      title: 'Backup Diário Real',
      projectId: pActive.id,
      occurrences: {
        [TODAY]: 'failed',
        [addDays(TODAY, -1)]: 'failed',
        [addDays(TODAY, -2)]: 'failed',
      },
    }),
  ];

  const data = emptyData();
  data.settings.profile = 'intelligent';
  data.projects = [pActive, pInactive];
  data.tasks = tasks;
  data.goals = goals;
  data.focusSessions = focusSessions;
  data.recurringTasks = recurringTasks;
  return data;
}

const ENGLISH_LEAK_PATTERNS = [
  /Overdue deadline/i,
  /Due today or tomorrow/i,
  /Due within \d+ days/i,
  /\bPriority:/i,
  /\bIn progress\b/i,
  /\bActive project\b/i,
  /\bOverdue task\b/i,
  /\bUpcoming deadline\b/i,
  /Project without recent activity/i,
  /\bGoal completed\b/i,
  /No target date set/i,
  /No updates for/i,
  /Progress appears behind/i,
  /Focus sessions concentrated/i,
  /Consistent daily focus rhythm/i,
  /Repeated focus on/i,
  /has overdue tasks with recorded focus time/i,
  /has no recent updates/i,
  /task\(s\) with critical classification/i,
  /is the most urgent task/i,
  /day\(s\) overdue/i,
  /day\(s\) remaining/i,
  /\{\{?\w+\}?\}/,
  /\?\s*"s"\s*:/,
];

function expectNoEnglishLeaks(strings: string[]) {
  for (const s of strings) {
    for (const pattern of ENGLISH_LEAK_PATTERNS) {
      expect(s, `Unexpected leak matching ${pattern} in "${s}"`).not.toMatch(pattern);
    }
  }
}

const PROACTIVE_CFG: ProactiveConfig = {
  deadlineHorizonDays: 3,
  projectInactivityDays: 14,
  maxNotifications: 50,
  debounceMs: 500,
  dedupWindowDays: 1,
  workloadThreshold: 5,
};

afterEach(() => {
  setLang('en');
});

describe('Intelligence complete localization (pt-MZ / en)', () => {
  it('localizes all engine outputs in pt-MZ while preserving real entity names', () => {
    setLang('pt-MZ');
    const data = buildRichData();
    const res = runIntelligence(data);

    expect(res.priorities.length).toBeGreaterThan(0);
    expect(res.risks.length).toBeGreaterThan(0);
    expect(res.goals!.analyses.length).toBe(4);
    expect(res.focus!.patterns.length).toBeGreaterThan(0);
    expect(res.contextual!.insights.length).toBeGreaterThan(0);
    expect(res.recommendations.length).toBeGreaterThan(0);

    const allStrings: string[] = [
      ...res.priorities.flatMap((p) => p.reasons),
      ...res.risks.flatMap((r) => [r.title, r.description, r.justification]),
      ...res.goals!.analyses.flatMap((g) => [g.assessment, ...g.evidence, ...(g.recommendation ? [g.recommendation] : [])]),
      ...res.focus!.patterns.flatMap((p) => [p.title, p.description, ...p.evidence]),
      ...res.contextual!.insights.flatMap((i) => [i.title, i.description, i.justification, ...(i.recommendation ? [i.recommendation] : [])]),
      ...res.recommendations.map((r) => r.text),
    ];

    expectNoEnglishLeaks(allStrings);

    // Real user entity titles must remain untouched
    expect(res.priorities.some((p) => p.title === 'Deploy Gateway')).toBe(true);
    expect(res.priorities.some((p) => p.projectName === 'Plataforma Orbital')).toBe(true);
    expect(res.goals!.analyses.some((g) => g.goalTitle === 'Lançar Beta Pública')).toBe(true);
    expect(res.contextual!.insights.some((i) => i.title.includes('Backup Diário Real'))).toBe(true);

    // relativeDue in pt-MZ
    expect(relativeDue(TODAY, TODAY)).toBe('Hoje');
    expect(relativeDue(addDays(TODAY, 1), TODAY)).toBe('Amanhã');
    expect(relativeDue(addDays(TODAY, 3), TODAY)).toBe('em 3 dias');
    expect(relativeDue(addDays(TODAY, -2), TODAY)).toBe('há 2 dias em atraso');
  });

  it('switches cleanly to English when lang changes to en', () => {
    setLang('en');
    const data = buildRichData();
    const res = runIntelligence(data);

    expect(res.priorities[0].reasons.some((r) => r.includes('Overdue deadline'))).toBe(true);
    expect(res.risks.some((r) => r.title === 'Overdue task')).toBe(true);
    expect(res.goals!.analyses.some((g) => g.assessment === 'Goal completed')).toBe(true);
    expect(res.focus!.patterns.some((p) => p.title.includes('Focus sessions concentrated'))).toBe(true);
    expect(res.contextual!.insights.some((i) => i.title.includes('overdue tasks with recorded focus time'))).toBe(true);
    expect(relativeDue(addDays(TODAY, -2), TODAY)).toBe('2d overdue');
  });

  it('focus pattern descriptions stay free of causality claims in both languages', () => {
    const data = buildRichData();
    for (const lang of ['pt-MZ', 'en'] as const) {
      setLang(lang);
      const res = runIntelligence(data);
      for (const p of res.focus!.patterns) {
        expect(p.description).not.toMatch(/produtiv|productive|causal|causa/i);
      }
    }
  });
});

describe('Proactive notifications localization & legacy persistence', () => {
  it('all 7 proactive detectors emit structured i18n copy that switches between pt-MZ and en', () => {
    setLang('pt-MZ');
    const data = buildRichData();
    const intel = runIntelligence(data);
    const ctx: ProactiveContext = {
      today: TODAY,
      data: {
        tasks: data.tasks,
        projects: data.projects,
        goals: data.goals,
        recurringTasks: data.recurringTasks,
        focusSessions: data.focusSessions,
        activity: data.activity,
      },
      intelligence: intel,
      profile: 'intelligent',
      lastCheck: Date.now(),
    };

    const all = [
      ...detectDeadlineAlerts(ctx, PROACTIVE_CFG, []),
      ...detectOverdueAlerts(ctx, PROACTIVE_CFG, []),
      ...detectProjectAlerts(ctx, PROACTIVE_CFG, []),
      ...detectGoalAlerts(ctx, PROACTIVE_CFG, []),
      ...detectWorkloadAlerts(ctx, PROACTIVE_CFG, []),
      ...detectContextualAlerts(ctx, PROACTIVE_CFG, []),
      ...detectRecurringAlerts(ctx, PROACTIVE_CFG, []),
    ];

    expect(all.length).toBeGreaterThanOrEqual(7);

    // Every generated notification should have i18n metadata and clean pt-MZ strings
    const ptStrings: string[] = [];
    for (const n of all) {
      expect(n.i18n).toBeDefined();
      const copy = resolveNotificationCopy(n, t);
      ptStrings.push(copy.title, copy.description, copy.justification, copy.actionLabel ?? '');
    }
    expectNoEnglishLeaks(ptStrings);

    // Switch to English without regenerating notifications
    setLang('en');
    const deadlineEn = resolveNotificationCopy(all.find((n) => n.category === 'deadline')!, t);
    const overdueEn = resolveNotificationCopy(all.find((n) => n.category === 'overdue')!, t);
    const goalEn = resolveNotificationCopy(all.find((n) => n.category === 'goal')!, t);
    const workloadEn = resolveNotificationCopy(all.find((n) => n.category === 'workload')!, t);
    const recurringEn = resolveNotificationCopy(all.find((n) => n.category === 'recurring')!, t);
    expect(deadlineEn.title).toContain('Deadline approaching:');
    expect(overdueEn.title).toContain('overdue task');
    expect(goalEn.title).toContain('Goal "');
    expect(workloadEn.title).toContain('High workload');
    expect(recurringEn.title).toContain('Recurring task "');
  });

  it('legacy persisted notifications (without i18n metadata) render in active language while preserving state', () => {
    const legacyNotifs: ProactiveNotification[] = [
      {
        ...createNotification({
          category: 'deadline',
          origin: 'deadline_approaching',
          level: 'high',
          title: 'Deadline approaching: Relatório Trimestral',
          description: 'Task "Relatório Trimestral" is due tomorrow (project: Finanças).',
          justification: 'Due date: 2026-12-29, 1 day(s) remaining.',
          related: { tasks: ['t1'], projects: ['p1'], goals: [], recurringTasks: [] },
          fingerprint: 'deadline:deadline_approaching:t1',
          action: { label: 'Open task', type: 'navigate', target: '#/tasks?task=t1' },
        }),
        state: 'read',
      },
      createNotification({
        category: 'goal',
        origin: 'goal_at_risk',
        level: 'high',
        title: 'Goal "Ler 12 Livros" is past its target date',
        description: '5 day(s) past target date, no updates for 20 day(s).',
        justification: 'Goal: Ler 12 Livros. Progress: 4/12 livros (33%). Target date: 2026-12-23. No recent progress updates. No explicitly linked tasks.',
        related: { tasks: [], projects: [], goals: ['g1'], recurringTasks: [] },
        fingerprint: 'goal:goal_at_risk:g1',
        action: { label: 'Open goal', type: 'navigate', target: '#/goals/g1' },
      }),
      {
        ...createNotification({
          category: 'contextual',
          origin: 'contextual_goal_stagnation',
          level: 'medium',
          title: 'Goal "Plano 2027" has no recent updates',
          description: 'Last update was 45 days ago. Progress: 20%.',
          justification: 'Extended inactivity on a goal may indicate lost momentum, shifted priorities, or need for decomposition.',
          related: { tasks: [], projects: [], goals: ['g2'], recurringTasks: [] },
          fingerprint: 'contextual:contextual_goal_stagnation:g2',
          action: { label: 'Open goal', type: 'navigate', target: '#/goals/g2' },
        }),
        state: 'snoozed',
        snoozedUntil: Date.now() + 3600_000,
      },
    ];

    setLang('pt-MZ');
    const c1 = resolveNotificationCopy(legacyNotifs[0], t);
    expect(c1.title).toBe('Prazo próximo: Relatório Trimestral');
    expect(c1.description).toContain('amanhã');
    expect(c1.description).toContain('Finanças');
    expect(c1.actionLabel).toBe('Abrir tarefa');
    expect(legacyNotifs[0].state).toBe('read');

    const c2 = resolveNotificationCopy(legacyNotifs[1], t);
    expect(c2.title).toContain('O objetivo "Ler 12 Livros" ultrapassou a data-alvo');
    expect(c2.justification).toContain('Objetivo: Ler 12 Livros');
    expect(c2.actionLabel).toBe('Abrir objetivo');

    const c3 = resolveNotificationCopy(legacyNotifs[2], t);
    expect(c3.title).toContain('O objetivo "Plano 2027" não tem atualizações recentes');
    expect(c3.description).toContain('45 dias');
    expect(legacyNotifs[2].state).toBe('snoozed');
  });
});

describe('Profile separation matrix (Essential / Intelligent / Advanced)', () => {
  it('exposes Intelligence tab ONLY in Intelligent profile', () => {
    expect(hasProfileCapability('essential', 'intelligenceTab')).toBe(false);
    expect(hasProfileCapability('intelligent', 'intelligenceTab')).toBe(true);
    expect(hasProfileCapability('advanced', 'intelligenceTab')).toBe(false);

    expect(getVisibleNav('essential').some((n) => n.section === 'intelligence')).toBe(false);
    expect(getVisibleNav('intelligent').some((n) => n.section === 'intelligence')).toBe(true);
    expect(getVisibleNav('advanced').some((n) => n.section === 'intelligence')).toBe(false);
  });

  it('keeps Settings profile descriptions aligned with the 3-tier definition in pt-MZ and en', () => {
    setLang('pt-MZ');
    expect(t('settings.profile.desc.essential')).toContain('leve');
    expect(t('settings.profile.desc.intelligent')).toContain('notificações proativas');
    expect(t('settings.profile.desc.advanced')).toMatch(/fase posterior/i);

    setLang('en');
    expect(t('settings.profile.desc.essential')).toMatch(/lightweight/i);
    expect(t('settings.profile.desc.intelligent')).toMatch(/proactive notifications/i);
    expect(t('settings.profile.desc.advanced')).toMatch(/later phase/i);
  });
});
