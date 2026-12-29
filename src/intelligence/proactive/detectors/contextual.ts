// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Contextual Detector
// Detects cross-module situations from Contextual Intelligence.
// ─────────────────────────────────────────────────────────────

import { t as translate } from '../../../lib/i18n';
import type { ProactiveContext, ProactiveNotification, ProactiveConfig, ProactiveNotificationI18n } from '../types';
import { createNotification, generateFingerprint, shouldDeduplicate } from '../notification-state';
import { resolveNotificationCopy } from '../localize';
import type { ContextualIntelligenceResult } from '../../analyzers/contextual';

export function detectContextualAlerts(
  context: ProactiveContext,
  config: ProactiveConfig,
  existingNotifications: ProactiveNotification[]
): ProactiveNotification[] {
  const { intelligence } = context;
  const contextualResult = intelligence.contextual as ContextualIntelligenceResult | undefined;

  if (!contextualResult) return [];

  const notifications: ProactiveNotification[] = [];

  for (const insight of contextualResult.insights) {
    // Only alert on medium and above
    if (insight.level === 'low') continue;

    const fingerprint = generateFingerprint('contextual', `contextual_${insight.type}`, [
      ...insight.evidence.projectIds,
      ...insight.evidence.taskIds,
      ...insight.evidence.goalIds,
    ]);

    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (existing && shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      continue;
    }

    const category: ProactiveNotification['category'] = 'contextual';
    const actionKey = insight.evidence.projectIds.length > 0
      ? 'proactive.action.openProject'
      : insight.evidence.taskIds.length > 0
        ? 'proactive.action.openTask'
        : insight.evidence.goalIds.length > 0
          ? 'proactive.action.openGoal'
          : undefined;
    const actionTarget = insight.evidence.projectIds.length > 0
      ? `#/projects/${insight.evidence.projectIds[0]}`
      : insight.evidence.taskIds.length > 0
        ? `#/tasks/${insight.evidence.taskIds[0]}`
        : insight.evidence.goalIds.length > 0
          ? `#/goals/${insight.evidence.goalIds[0]}`
          : undefined;

    const i18n: ProactiveNotificationI18n | undefined = insight.i18n
      ? { ...insight.i18n, ...(actionKey ? { actionKey } : {}) }
      : (actionKey ? { actionKey } : undefined);

    const preview = i18n
      ? resolveNotificationCopy({
          id: '',
          category,
          origin: `contextual_${insight.type}` as ProactiveNotification['origin'],
          level: insight.level,
          title: insight.title,
          description: insight.description,
          justification: insight.justification,
          createdAt: 0,
          updatedAt: 0,
          state: 'active',
          snoozedUntil: null,
          related: { tasks: [], projects: [], goals: [], recurringTasks: [] },
          fingerprint,
          i18n,
        }, translate)
      : { title: insight.title, description: insight.description, justification: insight.justification, actionLabel: actionKey ? translate(actionKey) : undefined };

    const notification = createNotification({
      category,
      origin: `contextual_${insight.type}` as ProactiveNotification['origin'],
      level: insight.level,
      title: preview.title,
      description: preview.description,
      justification: preview.justification,
      related: {
        tasks: insight.evidence.taskIds,
        projects: insight.evidence.projectIds,
        goals: insight.evidence.goalIds,
        recurringTasks: insight.evidence.recurringTaskIds,
      },
      fingerprint,
      i18n,
      action: actionTarget && actionKey
        ? {
            label: preview.actionLabel ?? translate(actionKey),
            type: 'navigate' as const,
            target: actionTarget,
          }
        : undefined,
    });

    notifications.push(notification);
  }

  return notifications;
}