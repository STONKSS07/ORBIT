// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Notification State Management
// Handles persistence, deduplication, and lifecycle of notifications.
// ─────────────────────────────────────────────────────────────

import { uid } from '../../lib/id';
import { SNOOZE_DURATIONS } from '../../lib/date';
import type {
  ProactiveNotification,
  NotificationState,
} from './types';
import type { Task, Goal } from '../../data/types';

const STORAGE_KEY = 'orbit:proactive:notifications';
const STATE_VERSION = 1;

/** Generate a deterministic fingerprint for deduplication. */
export function generateFingerprint(
  category: string,
  origin: string,
  relatedIds: string[]
): string {
  const sorted = [...relatedIds].sort().join(',');
  return `${category}:${origin}:${sorted}`;
}

/** Check if a notification should be deduplicated. */
export function shouldDeduplicate(
  existing: ProactiveNotification,
  fingerprint: string,
  dedupWindowDays: number
): boolean {
  if (existing.fingerprint !== fingerprint) return false;
  // A resolved alert must be eligible again immediately if its condition returns.
  if (existing.state === 'resolved') return false;
  if (existing.state === 'dismissed' || existing.state === 'snoozed') return true;
  const windowMs = dedupWindowDays * 24 * 60 * 60 * 1000;
  return Date.now() - existing.createdAt < windowMs;
}

/** Create a new notification with deterministic ID. */
export function createNotification(
  params: Omit<ProactiveNotification, 'id' | 'createdAt' | 'updatedAt' | 'state' | 'snoozedUntil'>
): ProactiveNotification {
  return {
    ...params,
    id: `notif_${uid()}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    state: 'active',
    snoozedUntil: null,
  };
}

/** Build the i18n block for a recurring failed notification. */
export function buildRecurringI18n(
  title: string,
  count: number,
  daysAgo: number,
  startDate: string
): ProactiveNotification['i18n'] {
  return {
    titleKeyOne: 'proactive.recurring.title.one',
    titleKeyOther: 'proactive.recurring.title.other',
    titleParams: { title },
    descriptionKeyOne: 'proactive.recurring.description.one',
    descriptionKeyOther: 'proactive.recurring.description.other',
    descriptionParams: { count, daysAgo },
    justificationKey: 'proactive.recurring.justification',
    justificationKeyOne: 'proactive.recurring.justification.one',
    justificationKeyOther: 'proactive.recurring.justification.other',
    justificationParams: { count, startDate },
    actionKey: 'proactive.action.openRecurring',
    actionParams: {},
    pluralCount: count,
  };
}

/** Update notification state. */
export function updateNotificationState(
  notification: ProactiveNotification,
  newState: NotificationState,
  snoozeDurationMs?: number
): ProactiveNotification {
  const now = Date.now();
  const updated: ProactiveNotification = {
    ...notification,
    state: newState,
    updatedAt: now,
    snoozedUntil: newState === 'snoozed' && snoozeDurationMs ? now + snoozeDurationMs : null,
  };
  return updated;
}

/** Check if a notification should be auto-resolved based on current data. */
export function shouldAutoResolve(
  notification: ProactiveNotification,
  context: {
    today: string;
    tasks: Task[];
    projects: Array<{ id: string; archived: boolean; status: string }>;
    recurringTasks: Array<{ id: string; occurrences: Record<string, string>; status: string }>;
    goals: Goal[];
  }
): boolean {
  // Resolve overdue alerts if task is completed or deleted
  if (notification.category === 'overdue' || notification.category === 'deadline') {
    const taskExists = notification.related.tasks.some(
      (id) => context.tasks.some((t) => t.id === id && t.status !== 'done')
    );
    if (!taskExists) return true;
  }

  // Resolve recurring alerts if the recurrence is no longer failing
  if (notification.category === 'recurring') {
    const recurrenceStillFailing = notification.related.recurringTasks.some((id) => {
      const rt = context.recurringTasks.find((r) => r.id === id);
      if (!rt) return false;
      if (rt.status !== 'active') return false;
      const today = context.today;
      const recentFailures = Object.entries(rt.occurrences).filter(
        ([date, status]) => date <= today && status === 'failed'
      ).length;
      return recentFailures > 0;
    });
    if (!recurrenceStillFailing) return true;
  }

  // Resolve project alerts if project is completed or archived
  if (notification.category === 'project') {
    const projectActive = notification.related.projects.some((id) => {
      const p = context.projects.find((p) => p.id === id);
      return p && !p.archived && p.status !== 'completed';
    });
    if (!projectActive) return true;
  }

  // Resolve workload alerts if workload is no longer concentrated
  if (notification.category === 'workload') {
    const today = context.today;
    const dayTasks = context.tasks.filter(
      (t) => t.dueDate === today && t.status !== 'done'
    ).length;
    if (dayTasks < 3) return true; // threshold
  }

  // Resolve goal alerts if goal is no longer at risk
  if (notification.category === 'goal') {
    const goalStillAtRisk = notification.related.goals.some((id) => {
      const goal = context.goals.find((g) => g.id === id);
      if (!goal) return false;
      // Goal is at risk if: overdue, or no recent updates, or behind pace
      const isCompleted = goal.completedAt !== null;
      if (isCompleted) return false;
      const hasTargetDate = goal.targetDate !== null;
      if (hasTargetDate && goal.targetDate) {
        const today = context.today;
        const daysUntilTarget = Math.round((new Date(goal.targetDate).getTime() - new Date(today).getTime()) / 86_400_000);
        if (daysUntilTarget < 0) return true; // overdue
      }
      // Check for recent updates
      if (goal.updatedAt) {
        const updatedDateKey = new Date(goal.updatedAt).toISOString().split('T')[0];
        const daysSinceUpdate = Math.round((new Date(context.today).getTime() - new Date(updatedDateKey).getTime()) / 86_400_000);
        if (daysSinceUpdate > 28) return true; // stale threshold * 2
      }
      return false;
    });
    if (!goalStillAtRisk) return true;
  }

  // Resolve contextual alerts if the insight condition no longer exists
  // For contextual, we check if the evidence entities still exist and the condition is valid
  if (notification.category === 'contextual') {
    // Check if all referenced entities still exist
    const tasksExist = notification.related.tasks.every((id) =>
      context.tasks.some((t) => t.id === id && t.status !== 'done')
    );
    const projectsExist = notification.related.projects.every((id) =>
      context.projects.some((p) => p.id === id && !p.archived)
    );
    const goalsExist = notification.related.goals.every((id) =>
      context.goals.some((g) => g.id === id)
    );
    const recurringExist = notification.related.recurringTasks.every((id) =>
      context.recurringTasks.some((r) => r.id === id && r.status === 'active')
    );

    // If any evidence entity is gone, the insight condition is no longer valid
    if (!tasksExist || !projectsExist || !goalsExist || !recurringExist) {
      return true;
    }
  }

  return false;
}

/** Load notifications from storage. */
export function loadNotifications(): ProactiveNotification[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];
    const parsed = JSON.parse(stored);
    if (!parsed.version || parsed.version !== STATE_VERSION) return [];
    if (!Array.isArray(parsed.notifications)) return [];
    return parsed.notifications.filter((n: unknown): n is ProactiveNotification => {
      return typeof n === 'object' && n !== null && 'id' in n && typeof (n as Record<string, unknown>).id === 'string';
    });
  } catch {
    return [];
  }
}

/** Save notifications to storage. */
export function saveNotifications(notifications: ProactiveNotification[]): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: STATE_VERSION, notifications })
    );
  } catch {
    // Ignore storage errors (private mode, quota exceeded, etc.)
  }
}

/** Clean up old/resolved notifications beyond max limit. */
export function pruneNotifications(
  notifications: ProactiveNotification[],
  maxCount: number
): ProactiveNotification[] {
  // Keep active/read/snoozed first, then dismissed/resolved
  const priority: Record<NotificationState, number> = {
    active: 0,
    snoozed: 1,
    read: 2,
    dismissed: 3,
    resolved: 4,
  };

  const sorted = [...notifications].sort((a, b) => {
    const pa = priority[a.state] ?? 99;
    const pb = priority[b.state] ?? 99;
    if (pa !== pb) return pa - pb;
    return b.updatedAt - a.updatedAt; // newer first within same state
  });

  return sorted.slice(0, maxCount);
}

/** Calculate snooze duration from preset. */
export function getSnoozeDuration(preset: keyof typeof SNOOZE_DURATIONS): number {
  return SNOOZE_DURATIONS[preset];
}

/** Check if a notification is currently snoozed. */
export function isSnoozed(notification: ProactiveNotification): boolean {
  return notification.state === 'snoozed' && notification.snoozedUntil !== null && notification.snoozedUntil > Date.now();
}

/** Get notifications that should be visible (not snoozed, not resolved). */
export function getVisibleNotifications(notifications: ProactiveNotification[]): ProactiveNotification[] {
  return notifications.filter((n) => {
    if (n.state === 'resolved' || n.state === 'dismissed') return false;
    if (isSnoozed(n)) return false;
    return true;
  });
}