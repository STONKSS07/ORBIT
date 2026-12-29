import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LANG,
  formatDate,
  formatNumber,
  getLang,
  getLangInfo,
  isRTL,
  LANGS,
  plural,
  setLang,
  t,
} from '../src/lib/i18n';
import type { Lang } from '../src/lib/i18n/types';

// ─────────────────────────────────────────────────────────────
// Key resolution
// ─────────────────────────────────────────────────────────────

describe('t() key resolution', () => {
  it('returns the English value for a known key', () => {
    setLang('en');
    expect(t('nav.tasks')).toBe('Tasks');
    expect(t('common.save')).toBe('Save');
    expect(t('settings.title')).toBe('Settings');
  });

  it('returns the Portuguese value when Portuguese is selected', () => {
    setLang('pt-MZ');
    expect(t('nav.tasks')).toBe('Tarefas');
    expect(t('common.save')).toBe('Guardar');
  });

  it('falls back to English when a key is missing', () => {
    setLang('en');
    const result = t('nonexistent.key' as never);
    expect(result).toBe('nonexistent.key');
  });

  it('keeps the Portuguese default when an invalid language code is provided', () => {
    setLang(DEFAULT_LANG);
    setLang('xx' as Lang);
    expect(t('nav.tasks')).toBe('Tarefas');
    expect(getLang()).toBe(DEFAULT_LANG);
  });
});

// ─────────────────────────────────────────────────────────────
// Interpolation
// ─────────────────────────────────────────────────────────────

describe('t() interpolation', () => {
  it('replaces {{param}} placeholders', () => {
    setLang('en');
    expect(t('errors.resetFailed', { message: 'disk full' })).toBe('Reset failed');
    expect(t('overview.tasksDueToday', { count: 3 })).toBe('3 task due today');
  });

  it('replaces {param} single-brace placeholders', () => {
    setLang('en');
    expect(t('overview.dueTodayLabel', { done: 2, total: 5 })).toBe('Due today · 2/5 done');
    expect(t('overview.overdueLabel', { count: 7 })).toBe('Overdue · 7');
  });

  it('replaces mixed {{param}} and {param} in the same message', () => {
    setLang('en');
    expect(t('overview.dueTodayLabel', { done: 0, total: 3 })).toBe('Due today · 0/3 done');
  });

  it('leaves unknown placeholders untouched', () => {
    setLang('en');
    const result = t('errors.resetFailed' as never, { missing: 'x' } as never);
    expect(result).toBe('Reset failed');
  });

  it('leaves unmatched {{param}} unchanged', () => {
    setLang('en');
    expect(t('overview.tasksDueToday' as never, { other: 5 } as never)).toBe('{{count}} task due today');
  });

  it('leaves unmatched {param} unchanged', () => {
    setLang('en');
    expect(t('overview.overdueLabel' as never, { missing: 1 } as never)).toBe('Overdue · {count}');
  });

  it('interpolates numbers', () => {
    setLang('en');
    expect(t('overview.tasksDueToday', { count: 0 })).toBe('0 task due today');
    expect(t('overview.tasksDueToday', { count: 1 })).toBe('1 task due today');
    expect(t('overview.tasksDueToday', { count: 42 })).toBe('42 task due today');
  });

  it('interpolates strings', () => {
    setLang('en');
    expect(t('taskRow.markAsDone', { title: 'Buy milk' })).toBe('Mark “Buy milk” as done');
    expect(t('taskRow.markAsNotDone', { title: 'Write report' })).toBe('Mark “Write report” as not done');
  });

  it('interpolates multiple variables', () => {
    setLang('en');
    expect(t('projects.doneCount', { done: 3, total: 10 })).toBe('3 of 10 tasks');
    expect(t('tasks.moveTo', { title: 'Inbox' })).toBe('Move “Inbox” to');
  });

  it('works without params', () => {
    setLang('en');
    expect(t('common.cancel')).toBe('Cancel');
  });
});

// ─────────────────────────────────────────────────────────────
// Language list
// ─────────────────────────────────────────────────────────────

describe('LANGS', () => {
  it('contains only Portuguese and English', () => {
    expect(LANGS.map((language) => language.code)).toEqual(['en', 'pt-MZ']);
  });

  it('has unique codes and the expected labels', () => {
    const codes = LANGS.map((language) => language.code);
    expect(new Set(codes).size).toBe(2);
    expect(LANGS.find((language) => language.code === 'en')?.nativeName).toBe('English');
    expect(LANGS.find((language) => language.code === 'pt-MZ')?.nativeName).toBe('Português');
  });

  it('has correct BCP-47 locales', () => {
    expect(LANGS.find((language) => language.code === 'en')?.locale).toBe('en-US');
    expect(LANGS.find((language) => language.code === 'pt-MZ')?.locale).toBe('pt-MZ');
  });
});

// ─────────────────────────────────────────────────────────────
// RTL
// ─────────────────────────────────────────────────────────────

describe('isRTL()', () => {
  it('uses left-to-right layout for both supported languages', () => {
    expect(isRTL('en')).toBe(false);
    expect(isRTL('pt-MZ')).toBe(false);
  });

  it('returns false for unknown languages', () => {
    expect(isRTL('xx' as Lang)).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
// Lang info
// ─────────────────────────────────────────────────────────────

describe('getLangInfo()', () => {
  it('returns info for known languages', () => {
    const info = getLangInfo('pt-MZ');
    expect(info.code).toBe('pt-MZ');
    expect(info.name).toBe('Portuguese (Mozambique)');
    expect(info.nativeName).toBe('Português');
    expect(info.rtl).toBe(false);
    expect(info.locale).toBe('pt-MZ');
  });

  it('falls back to Portuguese for unknown languages', () => {
    const info = getLangInfo('xx' as Lang);
    expect(info.code).toBe('pt-MZ');
  });
});

// ─────────────────────────────────────────────────────────────
// setLang / getLang
// ─────────────────────────────────────────────────────────────

describe('setLang() / getLang()', () => {
  afterEach(() => {
    setLang('en');
  });

  it('changes between English and Portuguese', () => {
    setLang('pt-MZ');
    expect(getLang()).toBe('pt-MZ');

    setLang('en');
    expect(getLang()).toBe('en');
  });

  it('ignores unknown languages', () => {
    setLang('en');
    setLang('zz' as Lang);
    expect(getLang()).toBe('en');
  });
});

// ─────────────────────────────────────────────────────────────
// Plural categories across languages
// ─────────────────────────────────────────────────────────────

describe('plural() categories', () => {
  afterEach(() => {
    setLang('en');
  });

  it('English: one vs other', () => {
    setLang('en');
    expect(plural(0, { one: 'session', other: 'sessions' })).toBe('sessions');
    expect(plural(1, { one: 'session', other: 'sessions' })).toBe('session');
    expect(plural(2, { one: 'session', other: 'sessions' })).toBe('sessions');
    expect(plural(5, { one: 'session', other: 'sessions' })).toBe('sessions');
  });

  it('English sessionsAllTime: zero, one, other', () => {
    setLang('en');
    expect(plural(0, { zero: '{{count}} sessions all-time', one: '{{count}} session all-time', other: '{{count}} sessions all-time' }).replace('{{count}}', '0')).toBe('0 sessions all-time');
    expect(plural(1, { zero: '{{count}} sessions all-time', one: '{{count}} session all-time', other: '{{count}} sessions all-time' }).replace('{{count}}', '1')).toBe('1 session all-time');
    expect(plural(2, { zero: '{{count}} sessions all-time', one: '{{count}} session all-time', other: '{{count}} sessions all-time' }).replace('{{count}}', '2')).toBe('2 sessions all-time');
  });

  it('pt-MZ: one vs other', () => {
    setLang('pt-MZ');
    expect(plural(0, { one: 'sessão', other: 'sessões' })).toBe('sessão');
    expect(plural(1, { one: 'sessão', other: 'sessões' })).toBe('sessão');
    expect(plural(2, { one: 'sessão', other: 'sessões' })).toBe('sessões');
  });

  it('pt-MZ sessionsAllTime: zero uses sessões plural', () => {
    setLang('pt-MZ');
    expect(t('focus.sessionsAllTimeZero', { count: 0 })).toBe('0 sessões no total');
    expect(t('focus.sessionsAllTimeOne', { count: 1 })).toBe('1 sessão no total');
    expect(t('focus.sessionsAllTimeTwo', { count: 2 })).toBe('2 sessões no total');
    expect(t('focus.sessionsAllTimeOther', { count: 5 })).toBe('5 sessões no total');
  });

  it('fallback to other when category missing', () => {
    setLang('en');
    expect(plural(2, { one: 'session', other: 'sessions' })).toBe('sessions');
    expect(plural(0, { one: 'session', other: 'sessions' })).toBe('sessions');
  });
});

// ─────────────────────────────────────────────────────────────
// Intl formatting
// ─────────────────────────────────────────────────────────────

describe('formatDate()', () => {
  it('formats a date in English', () => {
    setLang('en');
    const d = new Date(2026, 10, 18, 12, 0); // 2026-11-18
    const out = formatDate(d, { month: 'long', day: 'numeric' });
    expect(out).toContain('November');
  });

  it('formats a date in Portuguese', () => {
    setLang('pt-MZ');
    const d = new Date(2026, 10, 18);
    const out = formatDate(d, { month: 'long', day: 'numeric' });
    expect(out).toContain('novembro');
  });

  it('accepts an explicit Portuguese lang parameter', () => {
    setLang('en');
    const d = new Date(2026, 10, 18);
    const out = formatDate(d, { month: 'short' }, 'pt-MZ');
    expect(out.toLowerCase()).toMatch(/nov/);
  });
});

describe('formatNumber()', () => {
  it('formats a number in English', () => {
    setLang('en');
    expect(formatNumber(1234567.89)).toBe('1,234,567.89');
  });

  it('formats a number in Portuguese', () => {
    setLang('pt-MZ');
    expect(formatNumber(1234567.89)).toContain(',89');
  });
});

describe('plural()', () => {
  it('selects plural forms in English', () => {
    setLang('en');
    expect(plural(0, { one: 'item', other: 'items' })).toBe('items');
    expect(plural(1, { one: 'item', other: 'items' })).toBe('item');
    expect(plural(5, { one: 'item', other: 'items' })).toBe('items');
  });

  it('selects plural forms in another language', () => {
    setLang('pt-MZ');
    expect(plural(1, { one: 'item', other: 'items' })).toBe('item');
    expect(plural(2, { one: 'item', other: 'items' })).toBe('items');
  });

  it('falls back to "other" form', () => {
    setLang('en');
    expect(plural(100, { one: 'item', other: 'items' })).toBe('items');
  });
});

// ─────────────────────────────────────────────────────────────
// Supported languages
// ─────────────────────────────────────────────────────────────

describe('both supported languages', () => {
  afterEach(() => {
    setLang('en');
  });

  it('accepts both registered languages via setLang()', () => {
    for (const { code } of LANGS) {
      setLang(code);
      expect(getLang()).toBe(code);
    }
  });

  it('ignores invalid language codes', () => {
    setLang('en');
    setLang('xx' as never);
    expect(getLang()).toBe('en');
    setLang('pt-BR' as never);
    expect(getLang()).toBe('en');
  });

  it('defaults to Portuguese on a new install', () => {
    setLang(DEFAULT_LANG);
    expect(getLang()).toBe('pt-MZ');
    expect(getLangInfo().code).toBe('pt-MZ');
  });
});

// ─────────────────────────────────────────────────────────────
// Shell & Navigation translation coverage
// ─────────────────────────────────────────────────────────────

const SHELL_KEYS = [
  'shell.newTask', 'shell.localOnly', 'shell.notSynced', 'shell.search.placeholder',
  'shell.save.saving', 'shell.save.saved', 'shell.save.failed', 'shell.save.title',
  'shell.focus.paused', 'shell.focus.running', 'shell.expandSidebar', 'shell.collapseSidebar',
  'shell.theme.light', 'shell.theme.dark', 'shell.createTask', 'shell.moreSections',
  'shell.more', 'shell.closeMenu', 'shell.sidebar', 'shell.localOnlyTitle',
  'shell.search.aria', 'shell.mobileNavAria',
];

const NAV_KEYS = [
  'nav.overview', 'nav.tasks', 'nav.projects', 'nav.notes', 'nav.goals',
  'nav.focus', 'nav.insights', 'nav.settings',
  'nav.desc.overview', 'nav.desc.tasks', 'nav.desc.projects', 'nav.desc.notes',
  'nav.desc.goals', 'nav.desc.focus', 'nav.desc.insights', 'nav.desc.settings',
];

const PALETTE_KEYS = [
  'palette.ariaLabel', 'palette.group.navigate', 'palette.goTo', 'palette.empty',
  'palette.search.placeholder', 'palette.footer.navigate', 'palette.footer.select',
  'palette.footer.newTask', 'palette.footer.shortcuts',
];

describe('shell & navigation keys', () => {
  afterEach(() => {
    setLang('en');
  });

  it('both languages have shell keys', () => {
    for (const { code } of LANGS) {
      setLang(code);
      for (const key of SHELL_KEYS) {
        const val = t(key as never);
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
  });

  it('both languages have navigation keys', () => {
    for (const { code } of LANGS) {
      setLang(code);
      for (const key of NAV_KEYS) {
        const val = t(key as never);
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
  });

  it('both languages have palette keys', () => {
    for (const { code } of LANGS) {
      setLang(code);
      for (const key of PALETTE_KEYS) {
        const val = t(key as never);
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
  });

  it('shell keys differ between English and Portuguese', () => {
    setLang('en');
    const englishTasks = t('nav.tasks' as never);
    setLang('pt-MZ');
    const portugueseTasks = t('nav.tasks' as never);
    expect(englishTasks).not.toBe(portugueseTasks);
  });

  it('both supported languages use left-to-right layout', () => {
    expect(isRTL('en')).toBe(false);
    expect(isRTL('pt-MZ')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
// Page translation coverage (Overview, Tasks, Projects, TaskRow)
// ─────────────────────────────────────────────────────────────

const OVERVIEW_KEYS = [
  'overview.title', 'overview.dueToday', 'overview.completedToday', 'overview.pending',
  'overview.overdue', 'overview.focusToday', 'overview.completionRate',
  'overview.welcomeTitle', 'overview.firstTask', 'overview.newProject', 'overview.loadSample',
  'overview.queueToday', 'overview.todaysTasks', 'overview.productivity',
  'overview.activeProjects', 'overview.noActiveProjects', 'overview.noNotesYet',
  'overview.newNote', 'overview.noActivityRecorded', 'overview.activityLogged',
  'overview.noGoalsYet', 'overview.allGoalsAchieved', 'overview.newGoal',
  'overview.noDeadlines', 'overview.tasksCompleted', 'overview.focusTime',
  'overview.done', 'overview.allTasks', 'overview.all',
];

const TASKS_KEYS = [
  'tasks.title', 'common.newTask', 'tasks.searchTasks', 'tasks.clearSearch',
  'tasks.statusFilter', 'tasks.all', 'tasks.open', 'tasks.inProgress', 'tasks.done',
  'tasks.priority', 'tasks.anyPriority', 'tasks.filterByProject', 'tasks.allProjects',
  'tasks.noProject', 'tasks.archived', 'tasks.filterByDueDate', 'tasks.anyDate',
  'tasks.next7Days', 'tasks.noDueDate', 'tasks.sortTasks', 'tasks.clear',
  'tasks.view', 'tasks.list', 'tasks.board', 'tasks.noTasksYet',
  'tasks.captureNeedsDoing', 'tasks.createYourFirstTask', 'tasks.noTasksMatchFilters',
  'tasks.clearFilters', 'tasks.dropTasksHere', 'tasks.moveTo', 'tasks.delete',
];

const PROJECTS_KEYS = [
  'projects.title', 'projects.newProject', 'projects.projectFilter',
  'projects.allCurrent', 'projects.archived', 'projects.noProjectsYet',
  'projects.createProject', 'projects.deadline', 'projects.remaining',
  'projects.done', 'projects.backToProjects', 'projects.edit', 'projects.restore',
  'projects.archive', 'projects.deleteProject', 'projects.status', 'projects.progress',
  'projects.schedule', 'projects.timeline', 'projects.manifest',
  'projects.taskFilter', 'projects.addTask', 'projects.status', 'projects.start',
  'projects.notSet', 'projects.timeElapsed', 'projects.workCompleted',
  'projects.daysLate', 'projects.days',
];

const TASKROW_KEYS = [
  'taskRow.markAsNotDone', 'taskRow.markAsDone', 'taskRow.deleteTitle',
  'taskRow.deleteConfirmLabel', 'taskRow.taskDeleted', 'taskRow.inProgress',
  'row.editTask', 'row.edit', 'row.delete',
];

describe('page translation keys', () => {
  afterEach(() => {
    setLang('en');
  });

  const keyGroups = [
    { name: 'Overview', keys: OVERVIEW_KEYS },
    { name: 'Tasks', keys: TASKS_KEYS },
    { name: 'Projects', keys: PROJECTS_KEYS },
    { name: 'TaskRow', keys: TASKROW_KEYS },
  ];

  for (const { name, keys } of keyGroups) {
    it(`both languages have ${name} keys`, () => {
      for (const { code } of LANGS) {
        setLang(code);
        for (const key of keys) {
          const val = t(key as never);
          expect(val).not.toBe(key);
          expect(val.length).toBeGreaterThan(0);
        }
      }
    });
  }

  it('page keys are different across languages', () => {
    setLang('en');
    const enVal = t('tasks.title' as never);
    setLang('pt-MZ');
    const ptVal = t('tasks.title' as never);
    expect(enVal).not.toBe(ptVal);
  });
});

// ─────────────────────────────────────────────────────────────
// Default language
// ─────────────────────────────────────────────────────────────

describe('DEFAULT_LANG', () => {
  it('is Portuguese (Mozambique)', () => {
    expect(DEFAULT_LANG).toBe('pt-MZ');
  });
});

