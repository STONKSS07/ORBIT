// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Event System
// Lightweight, typed event emitter for internal communication.
// ─────────────────────────────────────────────────────────────

import type { ProactiveTriggerEvent } from './types';

type EventHandler = (event: ProactiveTriggerEvent) => void;

class ProactiveEventBus {
  private handlers = new Set<EventHandler>();
  private queue: ProactiveTriggerEvent[] = [];
  private processing = false;
  private debounceTimer: number | null = null;
  private readonly debounceMs = 500;

  /** Subscribe to events. Returns unsubscribe function. */
  subscribe(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Emit an event to all subscribers (debounced for data_change events). */
  emit(event: ProactiveTriggerEvent): void {
    if (event.type === 'data_change') {
      this.queue.push(event);
      this.scheduleFlush();
    } else {
      this.deliver(event);
    }
  }

  /** Flush queued data_change events as a batch. */
  flush(): void {
    if (this.queue.length === 0) return;
    const batch = [...this.queue];
    this.queue = [];
    this.deliver({ type: 'batch', events: batch });
  }

  private scheduleFlush(): void {
    if (this.debounceTimer) return;
    this.debounceTimer = globalThis.setTimeout(() => {
      this.debounceTimer = null;
      this.flush();
    }, this.debounceMs);
  }

  private deliver(event: ProactiveTriggerEvent): void {
    if (this.processing) return;
    this.processing = true;
    try {
      for (const handler of this.handlers) {
        try {
          handler(event);
        } catch (e) {
          console.error('[Proactive] Event handler error:', e);
        }
      }
    } finally {
      this.processing = false;
    }
  }

  /** Clear all handlers and queue. */
  clear(): void {
    this.handlers.clear();
    this.queue = [];
    if (this.debounceTimer) {
      globalThis.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}

/** Singleton instance. */
export const proactiveEvents = new ProactiveEventBus();

/** Helper to emit data change events with normalized action names. */
export function emitDataChange(
  action: 'create' | 'update' | 'delete' | 'complete' | 'status_change' | 'priority_change' | 'due_date_change',
  entityType: 'task' | 'project' | 'goal' | 'recurring' | 'note' | 'focus',
  entityId: string
): void {
  proactiveEvents.emit({ type: 'data_change', action, entityType, entityId });
}

/** Emit specific lifecycle events. */
export function emitTaskCompleted(taskId: string): void {
  proactiveEvents.emit({ type: 'task_completed', taskId });
}

export function emitRecurrenceChanged(recurringId: string, date: string, status: 'completed' | 'failed'): void {
  proactiveEvents.emit({ type: 'recurrence_changed', recurringId, date, status });
}

export function emitProjectUpdated(projectId: string): void {
  proactiveEvents.emit({ type: 'project_updated', projectId });
}

export function emitGoalUpdated(goalId: string): void {
  proactiveEvents.emit({ type: 'goal_updated', goalId });
}

export function emitFocusCompleted(sessionId: string, taskId: string | null): void {
  proactiveEvents.emit({ type: 'focus_completed', sessionId, taskId });
}

export function emitAppStart(): void {
  proactiveEvents.emit({ type: 'app_start' });
}

export function emitAppFocus(): void {
  proactiveEvents.emit({ type: 'app_focus' });
}

export function emitPeriodicCheck(): void {
  proactiveEvents.emit({ type: 'periodic_check' });
}
