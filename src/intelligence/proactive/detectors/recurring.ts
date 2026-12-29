// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Recurring Task Detector
// Detects failed recurring task occurrences.
// ─────────────────────────────────────────────────────────────

import { diffDays } from '../../../lib/date';
import { t as translate } from '../../../lib/i18n';
import type { ProactiveContext, ProactiveNotification, ProactiveConfig } from '../types';
import { createNotification, generateFingerprint, shouldDeduplicate, buildRecurringI18n } from '../notification-state';
import { resolveNotificationCopy } from '../localize';

export function detectRecurringAlerts(
  context: ProactiveContext,
  config: ProactiveConfig,
  existingNotifications: ProactiveNotification[]
): ProactiveNotification[] {
  const { today, data } = context;
  const { recurringTasks } = data;
  const notifications: ProactiveNotification[] = [];

  // Find active recurring tasks with failed occurrences
  for (const rt of recurringTasks) {
    if (rt.status !== 'active') continue;

    // Count recent failed occurrences
    const failedOccurrences: { date: string; daysAgo: number }[] = [];
    for (const [date, status] of Object.entries(rt.occurrences)) {
      if (status !== 'failed') continue;
      if (date > today) continue; // future failures shouldn't happen but just in case
      const daysAgo = diffDays(date, today);
      failedOccurrences.push({ date, daysAgo });
    }

    if (failedOccurrences.length === 0) continue;

    // Sort by most recent first
    failedOccurrences.sort((a, b) => b.date.localeCompare(a.date));

    const recentFailures = failedOccurrences.slice(0, 5);
    const totalFailures = failedOccurrences.length;
    const mostRecent = recentFailures[0];

    const level: ProactiveNotification['level'] = totalFailures >= 3 ? 'high' : 'medium';

    const fingerprint = generateFingerprint('recurring', 'recurring_failed', [rt.id]);

    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (existing && shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      continue;
    }

    const i18n = buildRecurringI18n(rt.title, totalFailures, mostRecent.daysAgo, rt.startDate);
    const preview = resolveNotificationCopy({
      id: '',
      category: 'recurring',
      origin: 'recurring_failed',
      level,
      title: '',
      description: '',
      justification: '',
      createdAt: 0,
      updatedAt: 0,
      state: 'active',
      snoozedUntil: null,
      related: { tasks: [], projects: [], goals: [], recurringTasks: [] },
      fingerprint,
      i18n,
    }, translate);

    const notification = createNotification({
      category: 'recurring',
      origin: 'recurring_failed',
      level,
      title: preview.title,
      description: preview.description,
      justification: preview.justification,
      related: {
        tasks: [],
        projects: rt.projectId ? [rt.projectId] : [],
        goals: [],
        recurringTasks: [rt.id],
      },
      fingerprint,
      i18n,
      action: {
        label: preview.actionLabel ?? translate('proactive.action.openRecurring'),
        type: 'navigate',
        target: `#/tasks/${rt.id}`,
      },
    });

    notifications.push(notification);
  }

  return notifications;
}
