// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Notification Manager
// Central manager for creating, updating, and delivering notifications.
// ─────────────────────────────────────────────────────────────

import type {
  ProactiveNotification,
  ProactiveConfig,
  ProactiveContext,
  ProactiveEvaluationResult,
} from './types';
import {
  loadNotifications,
  saveNotifications,
  pruneNotifications,
  getVisibleNotifications,
  shouldAutoResolve,
} from './notification-state';
import {
  detectDeadlineAlerts,
  detectOverdueAlerts,
  detectRecurringAlerts,
  detectProjectAlerts,
  detectWorkloadAlerts,
  detectGoalAlerts,
  detectContextualAlerts,
} from './detectors';
import { DEFAULT_PROACTIVE_CONFIG } from './types';
import { hasProfileCapability } from '../capabilities';

export class ProactiveNotificationManager {
  private config: ProactiveConfig;
  private notifications: ProactiveNotification[] = [];
  private initialized = false;
  private context: ProactiveContext | null = null;
  private subscribers = new Set<(notifications: ProactiveNotification[]) => void>();
  private evaluationTimer: number | null = null;

  constructor(config: Partial<ProactiveConfig> = {}) {
    this.config = { ...DEFAULT_PROACTIVE_CONFIG, ...config };
  }

  /** Initialize the manager and load persisted notifications. */
  async initialize(context: ProactiveContext): Promise<void> {
    if (!hasProfileCapability(context.profile, 'proactiveNotifications')) return;
    if (this.initialized) return;

    this.context = context;
    this.notifications = loadNotifications();

    // Clean up snoozed notifications that have expired
    this.updateSnoozedStates();

    // Auto-resolve notifications that are no longer relevant
    this.autoResolve(context);

    // Prune to max count
    this.notifications = pruneNotifications(this.notifications, this.config.maxNotifications);

    saveNotifications(this.notifications);
    this.initialized = true;
    this.notifySubscribers();
  }

  /** Run a full evaluation cycle. */
  async evaluate(context: ProactiveContext): Promise<ProactiveEvaluationResult> {
    if (!hasProfileCapability(context.profile, 'proactiveNotifications')) {
      return {
        notifications: [],
        stats: { checked: 0, created: 0, updated: 0, resolved: 0, dismissed: 0 },
      };
    }

    this.context = context;
    this.updateSnoozedStates();

    const existing = [...this.notifications];
    let created = 0;
    let updated = 0;
    let resolved = 0;
    let dismissed = 0;

    // Run all detectors
    const newNotifications: ProactiveNotification[] = [];

    // 1. Deadline approaching
    newNotifications.push(...detectDeadlineAlerts(context, this.config, existing));

    // 2. Overdue tasks
    newNotifications.push(...detectOverdueAlerts(context, this.config, existing));

    // 3. Recurring task failures
    newNotifications.push(...detectRecurringAlerts(context, this.config, existing));

    // 4. Project issues
    newNotifications.push(...detectProjectAlerts(context, this.config, existing));

    // 5. Workload concentration
    newNotifications.push(...detectWorkloadAlerts(context, this.config, existing));

    // 6. Goal alerts (Intelligent/Advanced profiles)
    newNotifications.push(...detectGoalAlerts(context, this.config, existing));

    // 7. Contextual cross-module alerts (Intelligent/Advanced profiles)
    newNotifications.push(...detectContextualAlerts(context, this.config, existing));

    // Process new notifications
    for (const notification of newNotifications) {
      const existingIdx = existing.findIndex((n) => n.fingerprint === notification.fingerprint);
      if (existingIdx >= 0) {
        const existingNotif = existing[existingIdx];
        const now = Date.now();

        if (existingNotif.state === 'resolved') {
          // A previously resolved condition has returned: reactivate the same record.
          existing[existingIdx] = {
            ...existingNotif,
            ...notification,
            id: existingNotif.id,
            state: 'active',
            snoozedUntil: null,
            updatedAt: now,
          };
          created++;
        } else {
          // Preserve explicit user choices (read/dismissed/snoozed) while refreshing evidence.
          existing[existingIdx] = {
            ...existingNotif,
            ...notification,
            id: existingNotif.id,
            state: existingNotif.state,
            snoozedUntil: existingNotif.state === 'snoozed' ? existingNotif.snoozedUntil : null,
            createdAt: existingNotif.createdAt,
            updatedAt: now,
          };
          updated++;
        }
      } else {
        // New notification
        existing.push(notification);
        created++;
      }
    }

    // Auto-resolve notifications that are no longer relevant
    if (this.context) {
      const resolvedCount = this.autoResolve(this.context);
      resolved += resolvedCount;
    }

    // Prune to max count
    const pruned = pruneNotifications(existing, this.config.maxNotifications);
    dismissed += existing.length - pruned.length;

    this.notifications = pruned;
    saveNotifications(this.notifications);
    this.notifySubscribers();

    return {
      notifications: getVisibleNotifications(this.notifications),
      stats: { checked: 0, created, updated, resolved, dismissed },
    };
  }

  /** Get current visible notifications. */
  getNotifications(): ProactiveNotification[] {
    return getVisibleNotifications(this.notifications);
  }

  /** Get all notifications including hidden states. */
  getAllNotifications(): ProactiveNotification[] {
    return [...this.notifications];
  }

  /** Subscribe to notification changes. */
  subscribe(callback: (notifications: ProactiveNotification[]) => void): () => void {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  /** Manually dismiss a notification. */
  dismiss(notificationId: string): boolean {
    const idx = this.notifications.findIndex((n) => n.id === notificationId);
    if (idx === -1) return false;
    this.notifications[idx] = { ...this.notifications[idx], state: 'dismissed', updatedAt: Date.now() };
    saveNotifications(this.notifications);
    this.notifySubscribers();
    return true;
  }

  /** Snooze a notification. */
  snooze(notificationId: string, durationMs: number): boolean {
    const idx = this.notifications.findIndex((n) => n.id === notificationId);
    if (idx === -1) return false;
    this.notifications[idx] = {
      ...this.notifications[idx],
      state: 'snoozed',
      snoozedUntil: Date.now() + durationMs,
      updatedAt: Date.now(),
    };
    saveNotifications(this.notifications);
    this.notifySubscribers();
    return true;
  }

  /** Mark as read. */
  markRead(notificationId: string): boolean {
    const idx = this.notifications.findIndex((n) => n.id === notificationId);
    if (idx === -1) return false;
    this.notifications[idx] = { ...this.notifications[idx], state: 'read', updatedAt: Date.now() };
    saveNotifications(this.notifications);
    this.notifySubscribers();
    return true;
  }

  /** Clear all notifications (for testing/reset). */
  clear(): void {
    this.notifications = [];
    saveNotifications(this.notifications);
    this.notifySubscribers();
  }

  /** Update snoozed states based on current time. */
  private updateSnoozedStates(): void {
    const now = Date.now();
    let changed = false;
    for (const n of this.notifications) {
      if (n.state === 'snoozed' && n.snoozedUntil !== null && n.snoozedUntil <= now) {
        n.state = 'active';
        n.snoozedUntil = null;
        n.updatedAt = Date.now();
        changed = true;
      }
    }
    if (changed) saveNotifications(this.notifications);
  }

  /** Auto-resolve notifications that are no longer relevant. */
  private autoResolve(context: ProactiveContext): number {
    let count = 0;
    for (const n of this.notifications) {
      if (n.state === 'active' && shouldAutoResolve(n, {
        today: context.today,
        tasks: context.data.tasks,
        projects: context.data.projects,
        recurringTasks: context.data.recurringTasks,
        goals: context.data.goals,
      })) {
        n.state = 'resolved';
        n.updatedAt = Date.now();
        count++;
      }
    }
    return count;
  }

  private notifySubscribers(): void {
    const visible = getVisibleNotifications(this.notifications);
    for (const cb of this.subscribers) {
      try {
        cb(visible);
      } catch (e) {
        console.error('[Proactive] Subscriber error:', e);
      }
    }
  }

  /** Schedule periodic evaluation (only when app is visible). */
  schedulePeriodicCheck(intervalMs: number = 60_000): void {
    if (this.evaluationTimer) return;
    this.evaluationTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && this.context) {
        this.evaluate(this.context).catch(console.error);
      }
    }, intervalMs);
  }

  /** Stop periodic evaluation. */
  stopPeriodicCheck(): void {
    if (this.evaluationTimer) {
      window.clearInterval(this.evaluationTimer);
      this.evaluationTimer = null;
    }
  }

  /** Cleanup resources. */
  destroy(): void {
    this.stopPeriodicCheck();
    this.subscribers.clear();
    this.initialized = false;
    this.context = null;
  }
}

/** Singleton instance. */
export const proactiveManager = new ProactiveNotificationManager();
