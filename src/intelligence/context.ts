// ─────────────────────────────────────────────────────────────
// ORBIT Intelligence — Context Engine
// Reads existing ORBIT data and prepares a read-only analysis context.
// Does not duplicate the database nor create permanent copies.
// ─────────────────────────────────────────────────────────────

import { todayKey } from '../lib/date';
import type { AppData, Project, Task } from '../data/types';
import type { IntelligenceContext } from './types';

/** Build a lightweight, read-only context from live ORBIT data.
 * No copying of records beyond the references already held by the store.
 */
export function buildContext(data: AppData): IntelligenceContext {
  return {
    tasks: data.tasks,
    projects: data.projects,
    goals: data.goals,
    recurringTasks: data.recurringTasks,
    focusSessions: data.focusSessions,
    activity: data.activity,
    today: todayKey(),
  };
}

/** Return only open (non-done) tasks, the relevant subset for prioritization. */
export function openTasks(context: IntelligenceContext): readonly Task[] {
  return context.tasks.filter((t) => t.status !== 'done');
}

/** Return active projects (not archived, not completed). */
export function activeProjects(context: IntelligenceContext): readonly Project[] {
  return context.projects.filter((p) => !p.archived && p.status !== 'completed');
}

/** Lookup project name by id. */
export function projectNameFor(context: IntelligenceContext, projectId: string | null): string | null {
  if (!projectId) return null;
  const p = context.projects.find((x) => x.id === projectId);
  return p ? p.name : null;
}
