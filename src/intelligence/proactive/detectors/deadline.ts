// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Deadline Detector
// Detects tasks with approaching deadlines.
// ─────────────────────────────────────────────────────────────

import { diffDays } from '../../../lib/date';
import { t as translate } from '../../../lib/i18n';
import type { ProactiveContext, ProactiveNotification, ProactiveConfig, ProactiveNotificationI18n } from '../types';
import { createNotification, generateFingerprint, shouldDeduplicate } from '../notification-state';
import { resolveNotificationCopy } from '../localize';

export function detectDeadlineAlerts(
  context: ProactiveContext,
  config: ProactiveConfig,
  existingNotifications: ProactiveNotification[]
): ProactiveNotification[] {
  const { today, data } = context;
  const { tasks, projects } = data;
  const notifications: ProactiveNotification[] = [];

  // Horizon for "approaching" deadlines
  const horizonDays = config.deadlineHorizonDays;

  // Find pending tasks with due dates within horizon
  for (const task of tasks) {
    if (task.status === 'done') continue;
    if (!task.dueDate) continue;

    const daysUntil = diffDays(today, task.dueDate);
    if (daysUntil < 0) continue; // overdue handled by overdue detector
    if (daysUntil > horizonDays) continue;

    const project = task.projectId ? projects.find((p) => p.id === task.projectId) : null;
    const projectName = project?.name ?? null;

    const level: ProactiveNotification['level'] = daysUntil <= 1 ? 'high' : 'medium';
    const origin: ProactiveNotification['origin'] = 'deadline_approaching';
    const category: ProactiveNotification['category'] = 'deadline';

    const fingerprint = generateFingerprint(category, origin, [task.id]);

    // Check deduplication
    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (existing && shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      continue;
    }

    const whenPart = daysUntil === 0
      ? { key: 'proactive.relative.today' }
      : daysUntil === 1
        ? { key: 'proactive.relative.tomorrow' }
        : { key: 'proactive.relative.inDays', params: { days: daysUntil } };

    const justKey = daysUntil === 0
      ? 'proactive.deadline.just.zero'
      : daysUntil === 1
        ? 'proactive.deadline.just.one'
        : 'proactive.deadline.just.other';

    const i18n: ProactiveNotificationI18n = {
      titleKey: 'proactive.deadline.title',
      titleParams: { title: task.title },
      descriptionKey: projectName ? 'proactive.deadline.descWithProject' : 'proactive.deadline.desc',
      descriptionParams: projectName ? { title: task.title, project: projectName } : { title: task.title },
      justificationKey: justKey,
      justificationParams: { date: task.dueDate, days: daysUntil },
      actionKey: 'proactive.action.openTask',
      nestedParams: { when: whenPart },
    };

    const preview = resolveNotificationCopy(
      {
        id: '',
        category,
        origin,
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
      },
      translate,
    );

    const notification = createNotification({
      category,
      origin,
      level,
      title: preview.title,
      description: preview.description,
      justification: preview.justification,
      related: {
        tasks: [task.id],
        projects: project ? [project.id] : [],
        goals: [],
        recurringTasks: [],
      },
      fingerprint,
      i18n,
      action: {
        label: preview.actionLabel ?? translate('proactive.action.openTask'),
        type: 'navigate',
        target: `#/tasks?task=${task.id}`,
      },
    });

    notifications.push(notification);
  }

  return notifications;
}
