// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Overdue Detector
// Detects overdue tasks and groups them intelligently.
// ─────────────────────────────────────────────────────────────

import { diffDays } from '../../../lib/date';
import { t as translate } from '../../../lib/i18n';
import type { Task } from '../../../data/types';
import type { ProactiveContext, ProactiveNotification, ProactiveConfig, ProactiveNotificationI18n } from '../types';
import { createNotification, generateFingerprint, shouldDeduplicate } from '../notification-state';
import { resolveNotificationCopy } from '../localize';

function buildPreview(category: ProactiveNotification['category'], origin: ProactiveNotification['origin'], level: ProactiveNotification['level'], fingerprint: string, i18n: ProactiveNotificationI18n) {
  return resolveNotificationCopy({
    id: '', category, origin, level, title: '', description: '', justification: '',
    createdAt: 0, updatedAt: 0, state: 'active', snoozedUntil: null,
    related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint, i18n,
  }, translate);
}

export function detectOverdueAlerts(
  context: ProactiveContext,
  config: ProactiveConfig,
  existingNotifications: ProactiveNotification[]
): ProactiveNotification[] {
  const { today, data } = context;
  const { tasks, projects } = data;
  const notifications: ProactiveNotification[] = [];

  // Find overdue tasks
  const overdueTasks = tasks.filter(
    (t) => t.status !== 'done' && t.dueDate && diffDays(today, t.dueDate) < 0
  );

  if (overdueTasks.length === 0) return notifications;

  // Group by project for smarter messaging
  const byProject = new Map<string, Task[]>();
  const noProject: Task[] = [];

  for (const task of overdueTasks) {
    if (task.projectId) {
      const existing = byProject.get(task.projectId) ?? [];
      existing.push(task);
      byProject.set(task.projectId, existing);
    } else {
      noProject.push(task);
    }
  }

  // Create grouped notification for project-related overdue tasks
  for (const [projectId, tasksInProject] of byProject) {
    const project = projects.find((p) => p.id === projectId);
    const hasProjectName = Boolean(project?.name);
    const projectName = project?.name ?? translate('proactive.overdue.unknownProject');

    const highPriorityCount = tasksInProject.filter((t) => t.priority === 'high').length;
    const level: ProactiveNotification['level'] = highPriorityCount > 0 ? 'high' : 'medium';

    const fingerprint = generateFingerprint('overdue', 'deadline_overdue', [projectId]);

    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (existing && shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      continue;
    }

    const count = tasksInProject.length;
    const taskTitles = tasksInProject.map((t) => t.title).join(', ');
    const i18n: ProactiveNotificationI18n = {
      titleKeyOne: 'proactive.overdue.projectTitle.one',
      titleKeyOther: 'proactive.overdue.projectTitle.other',
      titleParams: { project: projectName, count },
      descriptionKeyOne: highPriorityCount > 0 ? 'proactive.overdue.descHigh.one' : 'proactive.overdue.desc.one',
      descriptionKeyOther: highPriorityCount > 0 ? 'proactive.overdue.descHigh.other' : 'proactive.overdue.desc.other',
      descriptionParams: { count, high: highPriorityCount },
      justificationKeyOne: 'proactive.overdue.projectJust.one',
      justificationKeyOther: 'proactive.overdue.projectJust.other',
      justificationParams: { count, project: projectName, tasks: taskTitles },
      actionKey: 'proactive.action.openProject',
      pluralCount: count,
      ...(hasProjectName ? {} : { nestedParams: { project: { key: 'proactive.overdue.unknownProject' } } }),
    };
    const preview = buildPreview('overdue', 'deadline_overdue', level, fingerprint, i18n);

    const notification = createNotification({
      category: 'overdue',
      origin: 'deadline_overdue',
      level,
      title: preview.title,
      description: preview.description,
      justification: preview.justification,
      related: {
        tasks: tasksInProject.map((t) => t.id),
        projects: [projectId],
        goals: [],
        recurringTasks: [],
      },
      fingerprint,
      i18n,
      action: {
        label: preview.actionLabel ?? translate('proactive.action.openProject'),
        type: 'navigate',
        target: `#/projects/${projectId}`,
      },
    });

    notifications.push(notification);
  }

  // Handle tasks without project
  if (noProject.length > 0) {
    const highPriorityCount = noProject.filter((t) => t.priority === 'high').length;
    const level: ProactiveNotification['level'] = highPriorityCount > 0 ? 'high' : 'medium';

    const ids = noProject.map((t) => t.id);
    const fingerprint = generateFingerprint('overdue', 'deadline_overdue', ids);

    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (!existing || !shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      const count = noProject.length;
      const taskTitles = noProject.map((t) => t.title).join(', ');
      const i18n: ProactiveNotificationI18n = {
        titleKeyOne: 'proactive.overdue.noProjectTitle.one',
        titleKeyOther: 'proactive.overdue.noProjectTitle.other',
        titleParams: { count },
        descriptionKeyOne: highPriorityCount > 0 ? 'proactive.overdue.descHigh.one' : 'proactive.overdue.desc.one',
        descriptionKeyOther: highPriorityCount > 0 ? 'proactive.overdue.descHigh.other' : 'proactive.overdue.desc.other',
        descriptionParams: { count, high: highPriorityCount },
        justificationKeyOne: 'proactive.overdue.noProjectJust.one',
        justificationKeyOther: 'proactive.overdue.noProjectJust.other',
        justificationParams: { count, tasks: taskTitles },
        actionKey: 'proactive.action.openTasks',
        pluralCount: count,
      };
      const preview = buildPreview('overdue', 'deadline_overdue', level, fingerprint, i18n);

      const notification = createNotification({
        category: 'overdue',
        origin: 'deadline_overdue',
        level,
        title: preview.title,
        description: preview.description,
        justification: preview.justification,
        related: {
          tasks: ids,
          projects: [],
          goals: [],
          recurringTasks: [],
        },
        fingerprint,
        i18n,
        action: {
          label: preview.actionLabel ?? translate('proactive.action.openTasks'),
          type: 'navigate',
          target: '#/tasks',
        },
      });

      notifications.push(notification);
    }
  }

  return notifications;
}
