// Pure Pomodoro state machine. Time is derived from absolute timestamps
// (`endsAt`), never from counting interval ticks, so throttled background
// tabs, sleeps, and refreshes cannot make the timer drift.

import { uid } from '../lib/id';
import { FOCUS_DURATIONS, type FocusMode, type FocusSession } from '../data/types';

export const CYCLE_LENGTH = 4; // focus sessions before a long break

export interface TimerState {
  mode: FocusMode;
  status: 'idle' | 'running' | 'paused';
  /** Absolute end time while running. */
  endsAt: number | null;
  /** Remaining time while idle/paused. */
  remainingMs: number;
  /** When the current session was first started (for the record). */
  startedAt: number | null;
  /** Focus sessions completed in the current cycle (0..3). */
  cycle: number;
  taskId: string | null;
  sessionId: string;
}

export function initialTimer(mode: FocusMode = 'focus', cycle = 0, taskId: string | null = null): TimerState {
  return {
    mode,
    status: 'idle',
    endsAt: null,
    remainingMs: FOCUS_DURATIONS[mode],
    startedAt: null,
    cycle,
    taskId,
    sessionId: uid('f_'),
  };
}

export function remaining(s: TimerState, now: number): number {
  if (s.status === 'running' && s.endsAt != null) return Math.max(0, s.endsAt - now);
  return s.remainingMs;
}

export function start(s: TimerState, now: number): TimerState {
  if (s.status === 'running') return s;
  return { ...s, status: 'running', endsAt: now + s.remainingMs, startedAt: s.startedAt ?? now };
}

export function pause(s: TimerState, now: number): TimerState {
  if (s.status !== 'running') return s;
  return { ...s, status: 'paused', remainingMs: remaining(s, now), endsAt: null };
}

export function reset(s: TimerState): TimerState {
  return initialTimer(s.mode, s.cycle, s.taskId);
}

export function switchMode(s: TimerState, mode: FocusMode): TimerState {
  return initialTimer(mode, s.cycle, s.taskId);
}

export function nextMode(mode: FocusMode, cycle: number): { mode: FocusMode; cycle: number } {
  if (mode !== 'focus') return { mode: 'focus', cycle };
  const done = cycle + 1;
  return done >= CYCLE_LENGTH ? { mode: 'long', cycle: 0 } : { mode: 'short', cycle: done };
}

export function isFinished(s: TimerState, now: number) {
  return s.status === 'running' && s.endsAt != null && now >= s.endsAt;
}

/** Complete the running session: returns the record to store and the next (idle) state. */
export function complete(s: TimerState, now: number): { session: FocusSession; next: TimerState } {
  const completedAt = Math.min(now, s.endsAt ?? now);
  const durationMs = FOCUS_DURATIONS[s.mode];
  const session: FocusSession = {
    id: s.sessionId,
    mode: s.mode,
    durationMs,
    startedAt: s.startedAt ?? completedAt - durationMs,
    completedAt,
    taskId: s.mode === 'focus' ? s.taskId : null,
  };
  const n = nextMode(s.mode, s.cycle);
  return { session, next: initialTimer(n.mode, n.cycle, s.taskId) };
}

/** Skip without recording. */
export function skip(s: TimerState): TimerState {
  const n = nextMode(s.mode, s.cycle);
  // Skipping a focus session should not advance the cycle.
  return initialTimer(n.mode, s.mode === 'focus' ? s.cycle : n.cycle, s.taskId);
}

export function isTimerState(v: unknown): v is TimerState {
  if (!v || typeof v !== 'object') return false;
  const s = v as TimerState;
  return (
    ['focus', 'short', 'long'].includes(s.mode) &&
    ['idle', 'running', 'paused'].includes(s.status) &&
    typeof s.remainingMs === 'number' &&
    typeof s.cycle === 'number' &&
    typeof s.sessionId === 'string'
  );
}

export const FOCUS_TOTAL = FOCUS_DURATIONS;
