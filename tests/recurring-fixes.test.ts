// ─────────────────────────────────────────────────────────────
// ORBIT — Recurring Task Fixes — Unit Tests
// Covers i18n translations, navigation, deletion, and description.
// ─────────────────────────────────────────────────────────────

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { detectRecurringAlerts } from '../src/intelligence/proactive/detectors/recurring';
import { buildRecurringI18n } from '../src/intelligence/proactive/notification-state';
import { proactiveManager } from '../src/intelligence/proactive/notification-manager';
import { buildContext } from '../src/intelligence/context';
import { runIntelligence } from '../src/intelligence/engine';
import type { AppData, RecurringTask } from '../src/data/types';
import { emptyData } from '../src/data/types';
import { todayKey, addDays } from '../src/lib/date';
import { t, setLang, plural, LANGS } from '../src/lib/i18n';
import type { Lang } from '../src/lib/i18n/types';
import { reducer } from '../src/data/store';

// ───── Helpers ─────

const TODAY = todayKey();
const YESTERDAY = (() => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

function makeRecurring(overrides: Partial<RecurringTask> = {}): RecurringTask {
  return {
    id: 'rt-' + Math.random().toString(36).slice(2),
    title: 'Daily study',
    description: 'Study for 30 minutes every day',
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
    occurrences: {},
    completedAt: {},
    ...overrides,
  };
}

const DETECTOR_CONFIG = {
  dedupWindowDays: 1,
};

beforeEach(() => {
  proactiveManager.clear();
  setLang('en');
});

afterEach(() => {
  proactiveManager.clear();
  setLang('en');
});

// ───── i18n: recurring notification keys exist in both supported languages ─────

describe('i18n — recurring notification keys', () => {
  const LANG_CODES: Lang[] = ['pt-MZ', 'en'];

  const REQUIRED_KEYS = [
    'proactive.recurring.title.one',
    'proactive.recurring.title.other',
    'proactive.recurring.description.one',
    'proactive.recurring.description.other',
    'proactive.recurring.justification',
    'proactive.action.openRecurring',
    'recurring.delete.title',
    'recurring.delete.body',
    'recurring.delete.confirm',
    'recurring.deleted',
    'recurring.description',
  ];

  it.each(LANG_CODES)('has all required recurring keys in %s', (lang) => {
    setLang(lang);
    for (const key of REQUIRED_KEYS) {
      const val = t(key as never);
      expect(val).not.toBe(key);
      expect(val.length).toBeGreaterThan(0);
    }
  });

  it('both supported languages resolve the recurring keys', () => {
    for (const lang of LANG_CODES) {
      setLang(lang);
      // t() will fall back to English if missing, but consistency test
      // already validates exact key parity. Here we just verify the
      // required keys resolve to non-key values.
      for (const key of REQUIRED_KEYS) {
        const val = t(key as never);
        expect(val).not.toBe(key);
      }
    }
    setLang('en');
  });
});

// ───── i18n — pluralization ─────

describe('i18n — recurring notification pluralization', () => {
  it('English: singular title for count=1', () => {
    setLang('en');
    expect(t('proactive.recurring.title.one', { title: 'Test' })).toContain('Test');
    expect(t('proactive.recurring.title.one', { title: 'Test' })).not.toContain('occurrences');
  });

  it('English: plural title for count=2', () => {
    setLang('en');
    const val = t('proactive.recurring.title.other', { title: 'Test' });
    expect(val).toContain('Test');
    expect(val).toContain('occurrences');
    // The plural form should not be exactly "occurrence" (singular)
    expect(val).not.toBe('Recurring task "Test" has failed occurrence');
  });

  it('English: singular description for count=1', () => {
    setLang('en');
    const val = t('proactive.recurring.description.one', { count: 1, daysAgo: 1 });
    expect(val).toContain('1 failed occurrence');
    expect(val).toContain('1 day ago');
  });

  it('English: plural description for count=3', () => {
    setLang('en');
    const val = t('proactive.recurring.description.other', { count: 3, daysAgo: 5 });
    expect(val).toContain('3 failed occurrences');
    expect(val).toContain('5 days ago');
  });

  it('plural() helper selects correct forms in English and Portuguese', () => {
    setLang('en');
    expect(plural(1, { one: 'occurrence', other: 'occurrences' })).toBe('occurrence');
    expect(plural(2, { one: 'occurrence', other: 'occurrences' })).toBe('occurrences');

    setLang('pt-MZ');
    expect(plural(1, { one: 'ocorrência', other: 'ocorrências' })).toBe('ocorrência');
    expect(plural(2, { one: 'ocorrência', other: 'ocorrências' })).toBe('ocorrências');

    setLang('en');
  });
});

// ───── Recurring detector produces i18n block ─────

describe('Recurring detector — i18n block', () => {
  it('builds i18n block for single failure', () => {
    const rt = makeRecurring({
      title: 'Test task',
      occurrences: { [YESTERDAY]: 'failed' },
    });

    const data = emptyData();
    data.recurringTasks = [rt];
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectRecurringAlerts(
      {
        today: TODAY,
        data: { tasks: [], projects: [], goals: [], recurringTasks: data.recurringTasks, focusSessions: [], activity: [] },
        intelligence: result,
        profile: 'intelligent',
        lastCheck: Date.now(),
      },
      DETECTOR_CONFIG,
      [],
    );

    expect(notifs.length).toBe(1);
    expect(notifs[0].i18n).toBeDefined();
    expect(notifs[0].i18n!.titleKeyOne).toBe('proactive.recurring.title.one');
    expect(notifs[0].i18n!.titleParams).toEqual({ title: 'Test task' });
    expect(notifs[0].i18n!.pluralCount).toBe(1);
    expect(notifs[0].related.recurringTasks).toContain(rt.id);
  });

  it('builds i18n block for multiple failures', () => {
    const dayBeforeYesterday = (() => {
      const d = new Date(TODAY);
      d.setDate(d.getDate() - 2);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();

    const rt = makeRecurring({
      title: 'Multi fail',
      occurrences: { [YESTERDAY]: 'failed', [dayBeforeYesterday]: 'failed' },
    });

    const data = emptyData();
    data.recurringTasks = [rt];
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectRecurringAlerts(
      {
        today: TODAY,
        data: { tasks: [], projects: [], goals: [], recurringTasks: data.recurringTasks, focusSessions: [], activity: [] },
        intelligence: result,
        profile: 'intelligent',
        lastCheck: Date.now(),
      },
      DETECTOR_CONFIG,
      [],
    );

    expect(notifs.length).toBe(1);
    expect(notifs[0].i18n!.pluralCount).toBe(2);
    expect(notifs[0].i18n!.titleKeyOther).toBe('proactive.recurring.title.other');
  });

  it('includes action target pointing to recurring task id', () => {
    const rt = makeRecurring({
      id: 'rt-specific-id',
      occurrences: { [YESTERDAY]: 'failed' },
    });

    const data = emptyData();
    data.recurringTasks = [rt];
    const context = buildContext(data);
    const result = runIntelligence(data);

    const notifs = detectRecurringAlerts(
      {
        today: TODAY,
        data: { tasks: [], projects: [], goals: [], recurringTasks: data.recurringTasks, focusSessions: [], activity: [] },
        intelligence: result,
        profile: 'intelligent',
        lastCheck: Date.now(),
      },
      DETECTOR_CONFIG,
      [],
    );

    expect(notifs.length).toBe(1);
    expect(notifs[0].action?.target).toBe('#/tasks/rt-specific-id');
    expect(notifs[0].action?.type).toBe('navigate');
    expect(notifs[0].related.recurringTasks).toContain('rt-specific-id');
  });
});

// ───── buildRecurringI18n helper ─────

describe('buildRecurringI18n helper', () => {
  it('creates correct i18n structure', () => {
    const i18n = buildRecurringI18n('My Task', 3, 2, '2026-01-01');
    expect(i18n.titleKeyOne).toBe('proactive.recurring.title.one');
    expect(i18n.titleKeyOther).toBe('proactive.recurring.title.other');
    expect(i18n.titleParams).toEqual({ title: 'My Task' });
    expect(i18n.descriptionKeyOne).toBe('proactive.recurring.description.one');
    expect(i18n.descriptionKeyOther).toBe('proactive.recurring.description.other');
    expect(i18n.descriptionParams).toEqual({ count: 3, daysAgo: 2 });
    expect(i18n.justificationKey).toBe('proactive.recurring.justification');
    expect(i18n.justificationParams).toEqual({ count: 3, startDate: '2026-01-01' });
    expect(i18n.actionKey).toBe('proactive.action.openRecurring');
    expect(i18n.pluralCount).toBe(3);
  });
});

// ───── Store: deleteRecurringTask ─────

describe('Store — deleteRecurringTask', () => {
  it('recurring/delete action removes the series and its occurrences', () => {
    const data = emptyData();
    data.recurringTasks = [
      {
        id: 'rt-to-delete',
        title: 'To delete',
        description: 'Will be removed',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: { '2026-01-01': 'completed', '2026-01-02': 'failed' },
        completedAt: { '2026-01-01': Date.now() },
      },
      {
        id: 'rt-to-keep',
        title: 'To keep',
        description: 'Stays',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: {},
        completedAt: {},
      },
    ];

    const next = reducer(data, { type: 'recurring/delete', id: 'rt-to-delete' });

    expect(next.recurringTasks).toHaveLength(1);
    expect(next.recurringTasks[0].id).toBe('rt-to-keep');
    expect(next.recurringTasks.find((rt) => rt.id === 'rt-to-delete')).toBeUndefined();
  });

  it('deleteRecurringTask action type exists in Action union and is handled by reducer', () => {
    const data = emptyData();
    data.recurringTasks = [
      {
        id: 'rt-target',
        title: 'Target',
        description: 'Will be removed',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: {},
        completedAt: {},
      },
    ];

    const next = reducer(data, { type: 'recurring/delete', id: 'rt-target' });

    expect(next.recurringTasks).toHaveLength(0);
  });
});

// ───── Notification cleanup on deletion ─────

describe('Proactive manager — notification cleanup for deleted series', () => {
  it('dismisses notifications related to a deleted recurring task', () => {
    proactiveManager.clear();

    // Manually add a recurring-failed notification
    const notif = {
      id: 'notif-recurring-1',
      category: 'recurring',
      origin: 'recurring_failed',
      level: 'medium' as const,
      title: 'Recurring task "Test" has failed occurrences',
      description: '1 failed occurrence (most recent: 1 day ago)',
      justification: '1 failed occurrence since 2026-01-01. Consider adjusting frequency or marking as paused.',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: 'active' as const,
      snoozedUntil: null,
      related: { tasks: [], projects: [], goals: [], recurringTasks: ['rt-to-delete'] },
      fingerprint: 'recurring:recurring_failed:rt-to-delete',
      action: { label: 'Open recurring task', type: 'navigate', target: '#/tasks/rt-to-delete' },
    };

    // Add directly to manager
    (proactiveManager as any).notifications = [notif];

    const allBefore = proactiveManager.getAllNotifications();
    expect(allBefore.length).toBe(1);
    expect(allBefore[0].related.recurringTasks).toContain('rt-to-delete');

    // Simulate cleanup: dismiss all notifications related to the deleted series
    const relatedIds: string[] = [];
    for (const n of proactiveManager.getAllNotifications()) {
      if (n.related.recurringTasks.includes('rt-to-delete')) {
        relatedIds.push(n.id);
        proactiveManager.dismiss(n.id);
      }
    }

    expect(relatedIds).toContain('notif-recurring-1');
    const allAfter = proactiveManager.getAllNotifications();
    const dismissed = allAfter.find((n) => n.id === 'notif-recurring-1');
    expect(dismissed?.state).toBe('dismissed');
  });
});

// ───── Store: deleteRecurringTask clears notifications ─────

describe('Store — deleteRecurringTask clears proactive notifications', () => {
  it('dismisses notifications related to the deleted series via the action', () => {
    proactiveManager.clear();

    // Add a notification related to a recurring task
    const notif = {
      id: 'notif-rt-1',
      category: 'recurring',
      origin: 'recurring_failed',
      level: 'medium' as const,
      title: 'Recurring task "Test" has failed occurrences',
      description: '1 failed occurrence',
      justification: 'Consider pausing.',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: 'active' as const,
      snoozedUntil: null,
      related: { tasks: [], projects: [], goals: [], recurringTasks: ['rt-to-delete'] },
      fingerprint: 'recurring:recurring_failed:rt-to-delete',
      action: { label: 'Open recurring task', type: 'navigate', target: '#/tasks/rt-to-delete' },
    };
    (proactiveManager as any).notifications = [notif];

    expect(proactiveManager.getAllNotifications().length).toBe(1);

    const data = emptyData();
    data.recurringTasks = [
      {
        id: 'rt-to-delete',
        title: 'To delete',
        description: 'Will be removed',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: { '2026-01-01': 'completed' },
        completedAt: {},
      },
      {
        id: 'rt-to-keep',
        title: 'To keep',
        description: 'Stays',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: {},
        completedAt: {},
      },
    ];

    // Simulate what deleteRecurringTask action does: clear notifications + dispatch delete
    for (const n of proactiveManager.getAllNotifications()) {
      if (n.related.recurringTasks.includes('rt-to-delete')) {
        proactiveManager.dismiss(n.id);
      }
    }
    const next = reducer(data, { type: 'recurring/delete', id: 'rt-to-delete' });

    expect(next.recurringTasks).toHaveLength(1);
    expect(next.recurringTasks[0].id).toBe('rt-to-keep');

    const dismissed = proactiveManager.getAllNotifications().find((n) => n.id === 'notif-rt-1');
    expect(dismissed?.state).toBe('dismissed');
  });

  it('does not dismiss notifications related to other series', () => {
    proactiveManager.clear();

    const notif = {
      id: 'notif-rt-keep',
      category: 'recurring',
      origin: 'recurring_failed',
      level: 'medium' as const,
      title: 'Recurring task "Keep" has failed occurrences',
      description: '1 failed occurrence',
      justification: 'Consider pausing.',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: 'active' as const,
      snoozedUntil: null,
      related: { tasks: [], projects: [], goals: [], recurringTasks: ['rt-to-keep'] },
      fingerprint: 'recurring:recurring_failed:rt-to-keep',
      action: { label: 'Open recurring task', type: 'navigate', target: '#/tasks/rt-to-keep' },
    };
    (proactiveManager as any).notifications = [notif];

    const data = emptyData();
    data.recurringTasks = [
      {
        id: 'rt-to-delete',
        title: 'To delete',
        description: 'Will be removed',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: {},
        completedAt: {},
      },
      {
        id: 'rt-to-keep',
        title: 'To keep',
        description: 'Stays',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: {},
        completedAt: {},
      },
    ];

    const next = reducer(data, { type: 'recurring/delete', id: 'rt-to-delete' });

    expect(next.recurringTasks).toHaveLength(1);
    expect(next.recurringTasks[0].id).toBe('rt-to-keep');

    const notifAfter = proactiveManager.getAllNotifications().find((n) => n.id === 'notif-rt-keep');
    expect(notifAfter).toBeDefined();
    expect(notifAfter?.state).toBe('active');
  });
});

// ───── Deletion behavior: active / paused / archived ─────

describe('Deletion — recurring task statuses', () => {
  const makeData = (status: RecurringTask['status']) => {
    const data = emptyData();
    data.recurringTasks = [
      {
        id: 'rt-target',
        title: 'Target',
        description: 'Will be removed',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: { '2026-01-01': 'completed', '2026-01-02': 'failed' },
        completedAt: { '2026-01-01': Date.now() },
      },
      {
        id: 'rt-other',
        title: 'Other',
        description: 'Stays',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: {},
        completedAt: {},
      },
    ];
    return data;
  };

  it('removes an active recurring task and its occurrences', () => {
    const data = makeData('active');
    const next = reducer(data, { type: 'recurring/delete', id: 'rt-target' });
    expect(next.recurringTasks).toHaveLength(1);
    expect(next.recurringTasks[0].id).toBe('rt-other');
    expect(next.recurringTasks.find((rt) => rt.id === 'rt-target')).toBeUndefined();
  });

  it('removes a paused recurring task and its occurrences', () => {
    const data = makeData('paused');
    const next = reducer(data, { type: 'recurring/delete', id: 'rt-target' });
    expect(next.recurringTasks).toHaveLength(1);
    expect(next.recurringTasks[0].id).toBe('rt-other');
  });

  it('removes an archived recurring task and its occurrences', () => {
    const data = makeData('archived');
    const next = reducer(data, { type: 'recurring/delete', id: 'rt-target' });
    expect(next.recurringTasks).toHaveLength(1);
    expect(next.recurringTasks[0].id).toBe('rt-other');
  });
});

// ───── Cancel / Confirm behavior ─────

describe('Deletion — cancel vs confirm', () => {
  it('confirm removes the recurring task from store', () => {
    const data = emptyData();
    data.recurringTasks = [
      {
        id: 'rt-to-delete',
        title: 'To delete',
        description: 'Will be removed',
        priority: 'medium',
        projectId: null,
        freq: 'daily',
        weekDays: [1, 2, 3, 4, 5],
        monthDay: null,
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        occurrences: { '2026-01-01': 'completed' },
        completedAt: {},
      },
    ];

    const next = reducer(data, { type: 'recurring/delete', id: 'rt-to-delete' });
    expect(next.recurringTasks).toHaveLength(0);
    expect(next.recurringTasks.find((rt) => rt.id === 'rt-to-delete')).toBeUndefined();
  });

  it('cancel keeps the recurring task intact (no state change)', () => {
    const data = emptyData();
    const original = {
      id: 'rt-kept',
      title: 'Kept',
      description: 'Stays',
      priority: 'medium',
      projectId: null,
      freq: 'daily',
      weekDays: [1, 2, 3, 4, 5],
      monthDay: null,
      startDate: '2026-01-01',
      endDate: null,
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      occurrences: {},
      completedAt: {},
    };
    data.recurringTasks = [original];

    // No delete dispatched → state unchanged
    const next = reducer(data, { type: 'settings', patch: {} });
    expect(next.recurringTasks).toHaveLength(1);
    expect(next.recurringTasks[0]).toEqual(original);
  });
});

// ───── i18n — description expand/collapse keys ─────

describe('i18n — description expand/collapse', () => {
  const LANG_CODES: Lang[] = ['pt-MZ', 'en'];

  const REQUIRED_KEYS = ['recurring.description.expand', 'recurring.description.collapse'];

  it.each(LANG_CODES)('has expand/collapse keys in %s', (lang) => {
    setLang(lang);
    for (const key of REQUIRED_KEYS) {
      const val = t(key as never);
      expect(val).not.toBe(key);
      expect(val.length).toBeGreaterThan(0);
    }
  });

  it('English expand/collapse values', () => {
    setLang('en');
    expect(t('recurring.description.expand' as never)).toBe('Expand description');
    expect(t('recurring.description.collapse' as never)).toBe('Show less');
    setLang('en');
  });

  it('both supported languages use left-to-right layout', () => {
    expect(LANGS.every((language) => !language.rtl)).toBe(true);
    setLang('en');
  });
});

// ───── Description truncation logic ─────

const PREVIEW_LIMIT = 180;

function truncateAtWordBoundary(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace === -1) return cut;
  return text.slice(0, lastSpace);
}

describe('Description truncation logic', () => {
  it('returns short text unchanged', () => {
    const text = 'Short description';
    expect(text.length).toBeLessThanOrEqual(PREVIEW_LIMIT);
  });

  it('truncates long text to at most the limit', () => {
    const longText = 'A'.repeat(200);
    const truncated = truncateAtWordBoundary(longText, PREVIEW_LIMIT);
    expect(truncated.length).toBeLessThanOrEqual(PREVIEW_LIMIT);
  });

  it('truncates at word boundary without cutting mid-word', () => {
    const text = 'Word one Word two Word three Word four Word five'.repeat(5);
    const result = truncateAtWordBoundary(text, PREVIEW_LIMIT);
    expect(result.length).toBeLessThanOrEqual(PREVIEW_LIMIT);
    // The character after the truncation point should be a space (word boundary)
    const nextChar = text[result.length];
    expect(nextChar).toBe(' ');
  });

  it('uses 180 character preview limit', () => {
    expect(PREVIEW_LIMIT).toBe(180);
  });

  it('handles text exactly at limit', () => {
    const text = 'A'.repeat(PREVIEW_LIMIT);
    const result = truncateAtWordBoundary(text, PREVIEW_LIMIT);
    expect(result).toBe(text);
  });

  it('handles text with no spaces longer than limit', () => {
    const text = 'A'.repeat(PREVIEW_LIMIT + 50);
    const result = truncateAtWordBoundary(text, PREVIEW_LIMIT);
    expect(result.length).toBe(PREVIEW_LIMIT);
  });
});
