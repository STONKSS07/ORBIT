// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Goal Detector
// Detects goals at risk based on Goal Intelligence analysis.
// ─────────────────────────────────────────────────────────────

import { t as translate } from '../../../lib/i18n';
import type { ProactiveContext, ProactiveNotification, ProactiveConfig, ProactiveNotificationI18n, ProactiveNotificationI18nPart } from '../types';
import { createNotification, generateFingerprint, shouldDeduplicate } from '../notification-state';
import { resolveNotificationCopy } from '../localize';
import type { GoalIntelligenceResult } from '../../analyzers/goals';

export function detectGoalAlerts(
  context: ProactiveContext,
  config: ProactiveConfig,
  existingNotifications: ProactiveNotification[]
): ProactiveNotification[] {
  const { intelligence } = context;
  const goalResult = intelligence.goals as GoalIntelligenceResult | undefined;

  if (!goalResult) return [];

  const notifications: ProactiveNotification[] = [];

  // Check for goals at risk
  const atRiskGoals = goalResult.analyses.filter((g) => g.isAtRisk && !g.isCompleted);
  const overdueGoals = goalResult.analyses.filter((g) => g.isOverdue);

  // Group by risk type to avoid multiple notifications per goal
  for (const goal of [...overdueGoals, ...atRiskGoals.filter((g) => !g.isOverdue)]) {
    const isOverdue = goal.isOverdue;
    const origin = 'goal_at_risk';
    const level = isOverdue ? 'high' : goal.isAtRisk ? 'medium' : 'low';
    const category = 'goal';

    const fingerprint = generateFingerprint(category, origin, [goal.goalId]);
    const existing = existingNotifications.find((n) => n.fingerprint === fingerprint);
    if (existing && shouldDeduplicate(existing, fingerprint, config.dedupWindowDays)) {
      continue;
    }

    const descriptionParts: ProactiveNotificationI18nPart[] = [];
    if (goal.isOverdue && goal.daysUntilTarget !== null) {
      const days = Math.abs(goal.daysUntilTarget);
      descriptionParts.push({
        key: days === 1 ? 'proactive.goal.part.overdue.one' : 'proactive.goal.part.overdue.other',
        params: { days },
      });
    }
    if (!goal.hasRecentUpdates && goal.daysSinceLastUpdate !== null) {
      const days = goal.daysSinceLastUpdate;
      descriptionParts.push({
        key: days === 1 ? 'proactive.goal.part.noUpdates.one' : 'proactive.goal.part.noUpdates.other',
        params: { days },
      });
    }
    if (goal.isOnTrack === false) {
      descriptionParts.push({ key: 'proactive.goal.part.behindPace' });
    }
    if (!goal.hasTargetDate) {
      descriptionParts.push({ key: 'proactive.goal.part.noTargetDate' });
    }

    const justificationParts: ProactiveNotificationI18nPart[] = [
      { key: 'proactive.goal.just.goal', params: { title: goal.goalTitle } },
      goal.unit
        ? { key: 'proactive.goal.just.progress', params: { current: goal.current, target: goal.target, unit: goal.unit, percent: goal.progressPercent } }
        : { key: 'proactive.goal.just.progressNoUnit', params: { current: goal.current, target: goal.target, percent: goal.progressPercent } },
      goal.hasTargetDate && goal.targetDate
        ? { key: 'proactive.goal.just.targetDate', params: { date: goal.targetDate } }
        : { key: 'proactive.goal.just.noTargetDate' },
      goal.hasRecentUpdates && goal.daysSinceLastUpdate !== null
        ? {
            key: goal.daysSinceLastUpdate === 1 ? 'proactive.goal.just.lastUpdated.one' : 'proactive.goal.just.lastUpdated.other',
            params: { days: goal.daysSinceLastUpdate },
          }
        : { key: 'proactive.goal.just.noRecentUpdates' },
      goal.relatedTaskCount > 0
        ? {
            key: goal.relatedTaskCount === 1 ? 'proactive.goal.just.relatedTasks.one' : 'proactive.goal.just.relatedTasks.other',
            params: { count: goal.relatedTaskCount, open: goal.relatedOpenTaskCount },
          }
        : { key: 'proactive.goal.just.noLinkedTasks' },
    ];

    const i18n: ProactiveNotificationI18n = {
      titleKey: isOverdue ? 'proactive.goal.titleOverdue' : 'proactive.goal.titleAtRisk',
      titleParams: { title: goal.goalTitle },
      ...(descriptionParts.length > 0
        ? { descriptionParts, descriptionSeparator: ', ', descriptionSuffix: '.' }
        : { descriptionKey: 'proactive.goal.descFallback', descriptionParams: { percent: goal.progressPercent } }),
      justificationParts,
      justificationSeparator: '. ',
      justificationSuffix: '.',
      actionKey: 'proactive.action.openGoal',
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
        tasks: goal.relatedTaskIds,
        projects: goal.relatedProjectIds,
        goals: [goal.goalId],
        recurringTasks: [],
      },
      fingerprint,
      i18n,
      action: {
        label: preview.actionLabel ?? translate('proactive.action.openGoal'),
        type: 'navigate',
        target: `#/goals/${goal.goalId}`,
      },
    });

    notifications.push(notification);
  }

  return notifications;
}