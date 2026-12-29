// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Public API
// ─────────────────────────────────────────────────────────────

export { ProactiveCore, proactiveCore } from './rules';
export { ProactiveNotificationManager, proactiveManager } from './notification-manager';
export { proactiveEvents, emitDataChange, emitTaskCompleted, emitRecurrenceChanged, emitProjectUpdated, emitGoalUpdated, emitFocusCompleted, emitAppStart, emitAppFocus, emitPeriodicCheck } from './events';
export { resolveNotificationCopy } from './localize';
export type { ResolvedNotificationCopy, TranslateFn } from './localize';

export type {
  ProactiveConfig,
  ProactiveContext,
  ProactiveTriggerEvent,
  ProactiveEvaluationResult,
  ProactiveAlertCategory,
  ProactiveAlertOrigin,
  ProactiveNotification,
  NotificationState,
  AttentionLevel,
  ProactiveCoreOptions,
} from './types';

export {
  DEFAULT_PROACTIVE_CONFIG,
  SNOOZE_DURATIONS,
} from './types';

export {
  loadNotifications,
  saveNotifications,
  pruneNotifications,
  getVisibleNotifications,
  createNotification,
  generateFingerprint,
  shouldDeduplicate,
  updateNotificationState,
  shouldAutoResolve,
  isSnoozed,
  getSnoozeDuration,
} from './notification-state';

export {
  detectDeadlineAlerts,
  detectOverdueAlerts,
  detectRecurringAlerts,
  detectProjectAlerts,
  detectWorkloadAlerts,
  detectGoalAlerts,
  detectContextualAlerts,
} from './detectors';
