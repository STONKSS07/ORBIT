// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Project Detector
// Detects projects needing attention.
// ─────────────────────────────────────────────────────────────

import { diffDays } from '../../../lib/date';
import { t as translate } from '../../../lib/i18n';
import type { Project, Task } from '../../../data/types';
import type { ProactiveContext, ProactiveNotification, ProactiveConfig, ProactiveNotificationI18n, ProactiveNotificationI18nPart } from '../types';
import { createNotification, generateFingerprint, shouldDeduplicate } from '../notification-state';
import { resolveNotificationCopy } from '../localize';

export function detectProjectAlerts(
  context: ProactiveContext,
  config: ProactiveConfig,
  existingNotifications: ProactiveNotification[]
): ProactiveNotification[] {
  const { today, data } = context;
  const { projects, tasks } = data;
  const notifications: ProactiveNotification[] = [];

  // Filter active projects
  const activeProjects = projects.filter((p) => !p.archived && p.status !== 'completed');

  for (const project of activeProjects) {
    const projectTasks = tasks.filter((t) => t.projectId === project.id);
    const openTasks = projectTasks.filter((t) => t.status !== 'done');
    const overdueTasks = openTasks.filter((t) => t.dueDate && diffDays(today, t.dueDate) < 0);

    // Skip if no actionable issues
    if (overdueTasks.length === 0 && !project.deadline && projectTasks.length === 0) continue;

    // Check project deadline
    let hasDeadlineAlert = false;
    let deadlineDays: number | null = null;
    if (project.deadline) {
      const daysUntil = diffDays(today, project.deadline);
      if (daysUntil < 0) {
        hasDeadlineAlert = true;
        deadlineDays = Math.abs(daysUntil);
      } else if (daysUntil <= 7) {
        hasDeadlineAlert = true;
        deadlineDays = daysUntil;
      }
    }

    // Check project inactivity
    const lastActivity = getProjectLastActivity(project, projectTasks);
    const daysInactive = lastActivity ? diffDays(lastActivity, today) : null;
    const isInactive = daysInactive !== null && daysInactive > config.projectInactivityDays;

    // Determine if we should alert
    const hasIssues = overdueTasks.length > 0 || hasDeadlineAlert || isInactive;

    if (!hasIssues) continue;

    // Determine primary alert type and level
    let origin: ProactiveNotification['origin'];
    let level: ProactiveNotification['level'] = 'medium';

    if (overdueTasks.length > 0) {
      origin = 'project_overdue_tasks';
      level = openTasks.some((t) => t.priority === 'high') ? 'high' : 'medium';
    } else if (hasDeadlineAlert) {
      origin = 'project_deadline';
      level = deadlineDays !== null && deadlineDays <= 3 ? 'high' : 'medium';
    } else {
      origin = 'project_inactivity';
      level = 'low';
    }

    const category: ProactiveNotification['category'] = 'project';

    // Build related IDs
    const relatedTaskIds = projectTasks.map((t) => t.id);
    const fingerprint = generateFingerprint(category, origin, [project.id]);

    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (existing && shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      continue;
    }

    // Build structured description & justification parts for dynamic re-translation
    const descriptionParts: ProactiveNotificationI18nPart[] = [];
    if (overdueTasks.length > 0) {
      descriptionParts.push({
        key: overdueTasks.length === 1 ? 'proactive.project.part.overdue.one' : 'proactive.project.part.overdue.other',
        params: { count: overdueTasks.length },
      });
    }
    if (hasDeadlineAlert && deadlineDays !== null) {
      if (deadlineDays > 0) {
        descriptionParts.push({
          key: deadlineDays === 1 ? 'proactive.project.part.deadlineIn.one' : 'proactive.project.part.deadlineIn.other',
          params: { days: deadlineDays },
        });
      } else {
        const absDays = Math.abs(deadlineDays);
        descriptionParts.push({
          key: absDays === 1 ? 'proactive.project.part.deadlinePast.one' : 'proactive.project.part.deadlinePast.other',
          params: { days: absDays },
        });
      }
    }
    if (isInactive && daysInactive !== null) {
      descriptionParts.push({
        key: daysInactive === 1 ? 'proactive.project.part.inactive.one' : 'proactive.project.part.inactive.other',
        params: { days: daysInactive },
      });
    }

    const justificationParts = buildProjectJustificationParts(
      project, projectTasks, overdueTasks, hasDeadlineAlert, deadlineDays, isInactive, daysInactive,
    );

    const i18n: ProactiveNotificationI18n = {
      titleKey: 'proactive.project.title',
      titleParams: { project: project.name },
      descriptionParts,
      descriptionSeparator: ', ',
      descriptionSuffix: '.',
      justificationParts,
      justificationSeparator: '. ',
      justificationSuffix: '.',
      actionKey: 'proactive.action.openProject',
    };

    const preview = resolveNotificationCopy({
      id: '', category, origin, level, title: '', description: '', justification: '',
      createdAt: 0, updatedAt: 0, state: 'active', snoozedUntil: null,
      related: { tasks: [], projects: [], goals: [], recurringTasks: [] }, fingerprint, i18n,
    }, translate);

    const notification = createNotification({
      category,
      origin,
      level,
      title: preview.title,
      description: preview.description,
      justification: preview.justification,
      related: {
        tasks: relatedTaskIds,
        projects: [project.id],
        goals: [],
        recurringTasks: [],
      },
      fingerprint,
      i18n,
      action: {
        label: preview.actionLabel ?? translate('proactive.action.openProject'),
        type: 'navigate',
        target: `#/projects/${project.id}`,
      },
    });

    notifications.push(notification);
  }

  return notifications;
}

function getProjectLastActivity(project: Project, tasks: Task[]): string | null {
  let latest = project.updatedAt;
  for (const task of tasks) {
    if (task.updatedAt > latest) latest = task.updatedAt;
  }
  // Convert timestamp to date key
  const d = new Date(latest);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function buildProjectJustificationParts(
  project: Project,
  tasks: Task[],
  overdueTasks: Task[],
  hasDeadlineAlert: boolean,
  deadlineDays: number | null,
  isInactive: boolean,
  daysInactive: number | null
): ProactiveNotificationI18nPart[] {
  const parts: ProactiveNotificationI18nPart[] = [];

  parts.push({
    key: 'proactive.project.just.header',
    params: {
      project: project.name,
      status: translate(`labels.projectStatus.${project.status}`),
      priority: translate(`labels.priority.${project.priority}`),
    },
  });

  if (tasks.length > 0) {
    const open = tasks.filter((t) => t.status !== 'done').length;
    const done = tasks.filter((t) => t.status === 'done').length;
    parts.push({
      key: 'proactive.project.just.tasks',
      params: { open, done },
    });
  }

  if (overdueTasks.length > 0) {
    parts.push({
      key: overdueTasks.length === 1 ? 'proactive.project.part.overdue.one' : 'proactive.project.part.overdue.other',
      params: { count: overdueTasks.length },
    });
  }

  if (hasDeadlineAlert && deadlineDays !== null) {
    if (deadlineDays > 0) {
      parts.push({
        key: deadlineDays === 1 ? 'proactive.project.part.deadlineIn.one' : 'proactive.project.part.deadlineIn.other',
        params: { days: deadlineDays },
      });
    } else {
      const absDays = Math.abs(deadlineDays);
      parts.push({
        key: absDays === 1 ? 'proactive.project.part.deadlinePast.one' : 'proactive.project.part.deadlinePast.other',
        params: { days: absDays },
      });
    }
  }

  if (isInactive && daysInactive !== null) {
    parts.push({
      key: daysInactive === 1 ? 'proactive.project.just.lastActivity.one' : 'proactive.project.just.lastActivity.other',
      params: { days: daysInactive },
    });
  }

  return parts;
}
