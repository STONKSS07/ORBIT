// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Rules Engine
// High-level coordination of proactive intelligence.
// Sem polling: apenas temporizadores one-shot para o próximo
// acontecimento relevante.
// ─────────────────────────────────────────────────────────────

import { buildContext } from '../context';
import { runIntelligence } from '../engine';
import type { AppData } from '../../data/types';
import type {
  ProactiveContext,
  ProactiveConfig,
  ProactiveTriggerEvent,
} from './types';
import { proactiveEvents } from './events';
import { proactiveManager } from './notification-manager';
import { DEFAULT_PROACTIVE_CONFIG } from './types';
import { todayKey, addDays } from '../../lib/date';
import { hasProfileCapability } from '../capabilities';

export interface ProactiveCoreOptions {
  config?: Partial<ProactiveConfig>;
  autoStart?: boolean;
}

export class ProactiveCore {
  private config: ProactiveConfig;
  private initialized = false;
  private currentData: AppData | null = null;
  private unsubscribe: (() => void) | null = null;
  private evaluationTimeout: number | null = null;
  private nextCheckTimer: number | null = null;

  constructor(options: ProactiveCoreOptions = {}) {
    this.config = { ...DEFAULT_PROACTIVE_CONFIG, ...options.config };
  }

  /** Initialize the proactive core with current app data. */
  async initialize(data: AppData): Promise<void> {
    if (this.initialized) return;

    this.currentData = data;

    // Profile policy is enforced here as well as by the UI.
    if (!hasProfileCapability(data.settings.profile, 'proactiveNotifications')) {
      return;
    }

    // Build context and run initial intelligence
    const context = await this.buildProactiveContext(data);
    await proactiveManager.initialize(context);

    // Subscribe to events
    this.unsubscribe = proactiveEvents.subscribe((event) => this.handleEvent(event));

    this.initialized = true;

    // Schedule one-shot timer for the next relevant temporal event.
    this.scheduleNextCheck(data);
  }

  /** Update the core with new app data. */
  async updateData(data: AppData): Promise<void> {
    if (!this.initialized && hasProfileCapability(data.settings.profile, 'proactiveNotifications')) {
      await this.initialize(data);
      return;
    }

    if (!hasProfileCapability(data.settings.profile, 'proactiveNotifications')) {
      this.shutdown();
      return;
    }

    this.currentData = data;

    // Re-evaluate with new data
    const context = await this.buildProactiveContext(data);
    await proactiveManager.evaluate(context);

    // Re-schedule next check based on updated data
    this.scheduleNextCheck(data);
  }

  /** Handle incoming events using the latest Store snapshot, never the initialize-time snapshot. */
  private handleEvent(event: ProactiveTriggerEvent): void {
    const data = this.currentData;
    if (!data || !hasProfileCapability(data.settings.profile, 'proactiveNotifications')) return;

    // data_change events are batched by the event bus before reaching this handler.
    if (event.type === 'data_change' || event.type === 'batch') {
      this.scheduleEvaluation();
      return;
    }

    // Immediate evaluation for specific domain events.
    if (
      event.type === 'task_completed' ||
      event.type === 'recurrence_changed' ||
      event.type === 'project_updated' ||
      event.type === 'goal_updated' ||
      event.type === 'focus_completed'
    ) {
      this.scheduleEvaluation(100);
      return;
    }

    // App focus/start should refresh against current Store data immediately.
    if (event.type === 'app_start' || event.type === 'app_focus') {
      this.scheduleEvaluation(0);
      return;
    }

    if (event.type === 'periodic_check') {
      this.scheduleEvaluation();
    }
  }

  /** Schedule a debounced evaluation; data is read when the timer fires. */
  private scheduleEvaluation(delayMs: number = 500): void {
    if (this.evaluationTimeout) globalThis.clearTimeout(this.evaluationTimeout);
    this.evaluationTimeout = globalThis.setTimeout(() => {
      this.evaluationTimeout = null;
      this.runEvaluation().catch(console.error);
    }, delayMs);
  }

  /** Schedule a one-shot timer for the next relevant temporal event.
   *
   * Instead of a fixed interval, we calculate when the next important
   * time-based condition could change (e.g., next midnight, next deadline
   * crossing into "today") and schedule a single timer for that moment.
   * When the timer fires, we re-evaluate and schedule the next one.
   */
  private scheduleNextCheck(data: AppData): void {
    // Clear any existing one-shot timer
    if (this.nextCheckTimer) {
      globalThis.clearTimeout(this.nextCheckTimer);
      this.nextCheckTimer = null;
    }

    if (!this.initialized || data.settings.profile === 'essential') return;

    const today = todayKey();
    let nextMs: number | null = null;

    // 1. Next midnight (deadline status changes at day boundaries)
    const tomorrow = addDays(today, 1);
    const tomorrowMs = new Date(tomorrow).getTime();
    const msToMidnight = tomorrowMs - Date.now();
    if (msToMidnight > 0) {
      nextMs = msToMidnight;
    }

    // 2. Next deadline crossing into "today" horizon
    // Find the earliest deadline that is in the future but will become
    // "today" soonest (i.e., due tomorrow, then day after, etc.)
    const horizonDays = this.config.deadlineHorizonDays;
    for (let i = 1; i <= horizonDays; i++) {
      const checkDate = addDays(today, i);
      const hasTaskDue = data.tasks.some(
        (t) => t.status !== 'done' && t.dueDate === checkDate
      );
      if (hasTaskDue) {
        const dueDateMs = new Date(checkDate).getTime();
        const msToDue = dueDateMs - Date.now();
        if (msToDue > 0 && (nextMs === null || msToDue < nextMs)) {
          nextMs = msToDue;
        }
      }
    }

    // 3. Next project deadline
    for (const p of data.projects) {
      if (p.archived || p.status === 'completed' || !p.deadline) continue;
      const dueDateMs = new Date(p.deadline).getTime();
      const msToDue = dueDateMs - Date.now();
      if (msToDue > 0 && (nextMs === null || msToDue < nextMs)) {
        nextMs = msToDue;
      }
    }

    // Schedule the one-shot timer if we found a relevant time
    if (nextMs !== null && nextMs > 0) {
      // Cap at 24 hours to avoid extremely long timers
      const cappedMs = Math.min(nextMs, 24 * 60 * 60 * 1000);
      this.nextCheckTimer = globalThis.setTimeout(() => {
        this.nextCheckTimer = null;
        proactiveEvents.emit({ type: 'periodic_check' });
        // After firing, schedule the next one
        if (this.currentData) {
          this.scheduleNextCheck(this.currentData);
        }
      }, cappedMs);
    }
  }

  /** Run a full evaluation cycle against the most recent Store snapshot. */
  private async runEvaluation(): Promise<void> {
    const data = this.currentData;
    if (!data || !hasProfileCapability(data.settings.profile, 'proactiveNotifications')) return;

    const context = await this.buildProactiveContext(data);
    await proactiveManager.evaluate(context);
  }

  /** Build proactive context from app data. */
  private async buildProactiveContext(data: AppData): Promise<ProactiveContext> {
    const intelligence = runIntelligence(data, this.config);
    const context = buildContext(data);

    return {
      today: context.today,
      data: {
        tasks: data.tasks,
        projects: data.projects,
        goals: data.goals,
        recurringTasks: data.recurringTasks,
        focusSessions: data.focusSessions,
        activity: data.activity,
      },
      intelligence,
      profile: data.settings.profile,
      lastCheck: Date.now(),
    };
  }

  /** Shutdown the core (e.g., when profile changes to essential). */
  shutdown(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.evaluationTimeout) {
      globalThis.clearTimeout(this.evaluationTimeout);
      this.evaluationTimeout = null;
    }
    if (this.nextCheckTimer) {
      globalThis.clearTimeout(this.nextCheckTimer);
      this.nextCheckTimer = null;
    }
    proactiveManager.destroy();
    this.initialized = false;
    this.currentData = null;
  }

  /** Get current status for debugging. */
  getStatus(): { initialized: boolean; profile: string | null; notificationCount: number } {
    return {
      initialized: this.initialized,
      profile: this.currentData?.settings.profile ?? null,
      notificationCount: proactiveManager.getNotifications().length,
    };
  }
}

/** Singleton instance. */
export const proactiveCore = new ProactiveCore();
