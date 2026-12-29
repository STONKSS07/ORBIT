// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Workload Detector
// Detects concentration of tasks on specific days.
// ─────────────────────────────────────────────────────────────

import { addDays, diffDays } from '../../../lib/date';
import { t as translate } from '../../../lib/i18n';
import type { Task } from '../../../data/types';
import type { ProactiveContext, ProactiveNotification, ProactiveConfig, ProactiveNotificationI18n } from '../types';
import { createNotification, generateFingerprint, shouldDeduplicate } from '../notification-state';
import { resolveNotificationCopy } from '../localize';

export function detectWorkloadAlerts(
  context: ProactiveContext,
  config: ProactiveConfig,
  existingNotifications: ProactiveNotification[]
): ProactiveNotification[] {
  const { today, data } = context;
  const { tasks } = data;
  const notifications: ProactiveNotification[] = [];

  // Look at the next 14 days for task concentration
  const horizonDays = 14;
  const dailyCounts = new Map<string, Task[]>();

  // Initialize all days in horizon
  for (let i = 0; i <= horizonDays; i++) {
    const day = addDays(today, i);
    dailyCounts.set(day, []);
  }

  // Count open tasks per day
  for (const task of tasks) {
    if (task.status === 'done') continue;
    if (!task.dueDate) continue;
    if (task.dueDate < today) continue; // overdue handled elsewhere
    if (diffDays(today, task.dueDate) > horizonDays) continue;

    const existing = dailyCounts.get(task.dueDate) ?? [];
    existing.push(task);
    dailyCounts.set(task.dueDate, existing);
  }

  // Find days exceeding threshold
  for (const [day, dayTasks] of dailyCounts) {
    if (dayTasks.length < config.workloadThreshold) continue;

    const fingerprint = generateFingerprint('workload', 'workload_concentration', [day]);

    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (existing && shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      continue;
    }

    const daysUntil = diffDays(today, day);
    const whenPart = daysUntil === 0
      ? { key: 'proactive.relative.today' }
      : daysUntil === 1
        ? { key: 'proactive.relative.tomorrow' }
        : { key: 'proactive.relative.inDays', params: { days: daysUntil } };

    const level: ProactiveNotification['level'] = dayTasks.length >= config.workloadThreshold * 2 ? 'high' : 'medium';

    const i18n: ProactiveNotificationI18n = {
      titleKey: 'proactive.workload.title',
      descriptionKey: 'proactive.workload.desc',
      descriptionParams: { count: dayTasks.length },
      justificationKey: 'proactive.workload.just',
      justificationParams: {
        count: dayTasks.length,
        date: day,
        threshold: config.workloadThreshold,
        tasks: dayTasks.map((t) => t.title).join(', '),
      },
      actionKey: 'proactive.action.openTasks',
      nestedParams: { when: whenPart },
    };

    const preview = resolveNotificationCopy({
      id: '', category: 'workload', origin: 'workload_concentration', level,
      title: '', description: '', justification: '',
      createdAt: 0, updatedAt: 0, state: 'active', snoozedUntil: null,
      related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint, i18n,
    }, translate);

    const notification = createNotification({
      category: 'workload',
      origin: 'workload_concentration',
      level,
      title: preview.title,
      description: preview.description,
      justification: preview.justification,
      related: {
        tasks: dayTasks.map((t) => t.id),
        projects: [...new Set(dayTasks.map((t) => t.projectId).filter(Boolean))] as string[],
        goals: [],
        recurringTasks: [],
      },
      fingerprint,
      i18n,
      action: {
        label: preview.actionLabel ?? translate('proactive.action.openTasks'),
        type: 'navigate',
        target: `#/tasks?due=${day}`,
      },
    });

    notifications.push(notification);
  }

  return notifications;
}
