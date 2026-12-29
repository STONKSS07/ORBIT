// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Shared Types
// Pure TypeScript, no dependencies, deterministic by design.
// ─────────────────────────────────────────────────────────────

import type { DateKey, Project, RecurringTask, Task } from '../../data/types';
import type { IntelligenceResult } from '../types';
import type { TranslationParams } from '../../lib/i18n/types';

/** Categories of proactive alerts. */
export type ProactiveAlertCategory =
  | 'deadline'
  | 'overdue'
  | 'recurring'
  | 'project'
  | 'workload'
  | 'goal'
  | 'contextual';

/** Attention level for a notification. */
export type AttentionLevel = 'low' | 'medium' | 'high' | 'critical';

/** Lifecycle state of a notification. */
export type NotificationState = 'active' | 'read' | 'dismissed' | 'snoozed' | 'resolved';

/** Origin of a proactive alert. */
export type ProactiveAlertOrigin =
  | 'deadline_approaching'
  | 'deadline_overdue'
  | 'recurring_failed'
  | 'project_inactivity'
  | 'project_deadline'
  | 'project_overdue_tasks'
  | 'workload_concentration'
  | 'goal_at_risk'
  | 'contextual_goal_project_risk'
  | 'contextual_project_task_focus'
  | 'contextual_task_focus_pending'
  | 'contextual_recurring_project_link'
  | 'contextual_goal_stagnation';

/** Optional i18n reference for translating at render time.
 * When present, the UI layer translates using these keys/params
 * instead of displaying the hardcoded title/description strings.
 * This allows already-persisted notifications to follow language changes. */
export interface ProactiveNotificationI18nPart {
  key: string;
  params?: TranslationParams;
}

export interface ProactiveNotificationI18n {
  titleKey?: string;
  titleKeyOne?: string;
  titleKeyOther?: string;
  titleParams?: TranslationParams;
  descriptionKey?: string;
  descriptionKeyOne?: string;
  descriptionKeyOther?: string;
  descriptionParams?: TranslationParams;
  descriptionParts?: ProactiveNotificationI18nPart[];
  descriptionSeparator?: string;
  descriptionSuffix?: string;
  justificationKey?: string;
  justificationKeyOne?: string;
  justificationKeyOther?: string;
  justificationParams?: TranslationParams;
  justificationParts?: ProactiveNotificationI18nPart[];
  justificationSeparator?: string;
  justificationSuffix?: string;
  actionKey?: string;
  actionParams?: TranslationParams;
  nestedParams?: Record<string, ProactiveNotificationI18nPart>;
  pluralCount?: number;
}

/** A single proactive notification. */
export interface ProactiveNotification {
  id: string;
  category: ProactiveAlertCategory;
  origin: ProactiveAlertOrigin;
  level: AttentionLevel;
  title: string;
  description: string;
  justification: string;
  createdAt: number;
  updatedAt: number;
  state: NotificationState;
  snoozedUntil: number | null;
  /** Related entity identifiers for navigation and context. */
  related: {
    tasks: string[];
    projects: string[];
    goals: string[];
    recurringTasks: string[];
  };
  /** Data snapshot for deduplication and resolution checks. */
  fingerprint: string;
  /** Optional action for the notification. */
  action?: {
    label: string;
    type: 'navigate' | 'dismiss' | 'snooze';
    target?: string;
    snoozeDurationMs?: number;
  };
  i18n?: ProactiveNotificationI18n;
}

/** Configuration for the proactive core. */
export interface ProactiveConfig {
  /** Days within which a deadline is considered "approaching". */
  deadlineHorizonDays: number;
  /** Days of inactivity after which a project is flagged. */
  projectInactivityDays: number;
  /** Maximum notifications to keep in state. */
  maxNotifications: number;
  /** Debounce interval for batch processing (ms). */
  debounceMs: number;
  /** Minimum days between similar notifications for the same entity. */
  dedupWindowDays: number;
  /** Workload threshold: tasks per day considered concentrated. */
  workloadThreshold: number;
}

export const DEFAULT_PROACTIVE_CONFIG: ProactiveConfig = {
  deadlineHorizonDays: 3,
  projectInactivityDays: 14,
  maxNotifications: 50,
  debounceMs: 500,
  dedupWindowDays: 1,
  workloadThreshold: 5,
};

/** Event types that can trigger proactive checks. */
export type ProactiveTriggerEvent =
  | { type: 'app_start' }
  | { type: 'app_focus' }
  | { type: 'data_change'; action: string; entityType: string; entityId: string }
  | { type: 'task_completed'; taskId: string }
  | { type: 'recurrence_changed'; recurringId: string; date: DateKey; status: 'completed' | 'failed' }
  | { type: 'project_updated'; projectId: string }
  | { type: 'goal_updated'; goalId: string }
  | { type: 'focus_completed'; sessionId: string; taskId: string | null }
  | { type: 'periodic_check' }
  | { type: 'batch'; events: ProactiveTriggerEvent[] };

/** Context for proactive evaluation. */
export interface ProactiveContext {
  today: DateKey;
  data: {
    tasks: Task[];
    projects: Project[];
    goals: import('../../data/types').AppData['goals'];
    recurringTasks: RecurringTask[];
    focusSessions: import('../../data/types').AppData['focusSessions'];
    activity: import('../../data/types').AppData['activity'];
  };
  intelligence: IntelligenceResult;
  profile: 'essential' | 'intelligent' | 'advanced';
  lastCheck: number;
}

/** Result of a proactive evaluation cycle. */
export interface ProactiveEvaluationResult {
  notifications: ProactiveNotification[];
  stats: {
    checked: number;
    created: number;
    updated: number;
    resolved: number;
    dismissed: number;
  };
}

/** Snooze durations in milliseconds. */
export const SNOOZE_DURATIONS = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
} as const;

export interface ProactiveCoreOptions {
  config?: Partial<ProactiveConfig>;
  autoStart?: boolean;
}
