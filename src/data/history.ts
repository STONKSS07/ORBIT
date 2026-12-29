// ─────────────────────────────────────────────────────────────────────────────
// ORBIT — Historical Derivation Engine
// Pure functions to reconstruct historical series from real event data.
// No fabricated snapshots. No database writes. Read-only reconstruction.
// ─────────────────────────────────────────────────────────────────────────────

import {
  addDays,
  diffDays,
  toKey,
  todayKey,
  fromKey,
  formatKey,
} from '../lib/date';
import { pct } from '../lib/id';
import type { Task, Project, Goal, Activity, AppData, DateKey } from './types';

// ─────────────────────────────────────────────────────────────────────────────
// Types for derived historical series
// ─────────────────────────────────────────────────────────────────────────────

export interface HistoricalPoint {
  date: DateKey;
  value: number;
  source: 'task' | 'project' | 'goal' | 'overall';
  eventType?: string;
  eventRef?: string;
  label: string;
  title: string;
  isRealObservation: boolean;
  // For goals: the target at this point in time (if known)
  target?: number;
  // For tasks: total tasks at this point
  totalTasks?: number;
  completedTasks?: number;
}

export interface DailySeries {
  points: HistoricalPoint[];
  // Metadata about coverage
  firstRealDate: DateKey | null;
  lastRealDate: DateKey | null;
  hasGaps: boolean;
  gapRanges: Array<{ start: DateKey; end: DateKey; reason: string }>;
}

export interface DerivedHistory {
  tasks: DailySeries;
  projects: DailySeries;
  goals: DailySeries;
  overall: DailySeries;
}

// ─────────────────────────────────────────────────────────────────────────────
// TASKS HISTORY RECONSTRUCTION
// ─────────────────────────────────────────────────────────────────────────────

interface TaskEvent {
  type: 'created' | 'completed' | 'reopened' | 'moved' | 'updated' | 'deleted';
  date: DateKey;
  timestamp: number;
  taskId: string;
  taskTitle: string;
  previousStatus?: string;
  newStatus?: string;
  projectId?: string | null;
}

/**
 * Build a chronological stream of task state transitions from activity events.
 * Only uses events with demonstrable state changes (completedTask, reopenedTask, createdTask).
 * movedTask indicates a non-done status change but doesn't specify the new status.
 * updatedTask is ambiguous - we don't know what fields changed.
 * deletedTask may not have refId.
 */
function buildTaskEventStream(
  tasks: Task[],
  activity: Activity[]
): TaskEvent[] {
  const events: TaskEvent[] = [];

  // Map of current task state for reconciliation
  const taskMap = new Map<string, Task>();
  for (const t of tasks) {
    taskMap.set(t.id, t);
  }

  // Process activity in chronological order
  const sortedActivity = [...activity].sort((a, b) => a.at - b.at);

  for (const a of sortedActivity) {
    if (a.kind !== 'task' || !a.refId) continue;

    const task = taskMap.get(a.refId);
    if (!task && a.verb !== 'activity.createdTask' && a.verb !== 'activity.deletedTask') {
      // Task was deleted or we don't have it - skip ambiguous events
      continue;
    }

    const date = toKey(a.at);

    switch (a.verb) {
      case 'activity.createdTask': {
        events.push({
          type: 'created',
          date,
          timestamp: a.at,
          taskId: a.refId,
          taskTitle: a.label,
          newStatus: task?.status ?? 'todo',
          projectId: task?.projectId ?? null,
        });
        break;
      }
      case 'activity.completedTask': {
        events.push({
          type: 'completed',
          date,
          timestamp: a.at,
          taskId: a.refId,
          taskTitle: a.label,
          previousStatus: task?.status,
          newStatus: 'done',
          projectId: task?.projectId ?? null,
        });
        break;
      }
      case 'activity.reopenedTask': {
        events.push({
          type: 'reopened',
          date,
          timestamp: a.at,
          taskId: a.refId,
          taskTitle: a.label,
          previousStatus: 'done',
          newStatus: task?.status ?? 'todo',
          projectId: task?.projectId ?? null,
        });
        break;
      }
      case 'activity.movedTask': {
        // movedTask = status change between non-done statuses
        // We don't know the new status, but we know it changed
        events.push({
          type: 'moved',
          date,
          timestamp: a.at,
          taskId: a.refId,
          taskTitle: a.label,
          previousStatus: task?.status,
          newStatus: task?.status, // Unknown, but we mark that a change happened
          projectId: task?.projectId ?? null,
        });
        break;
      }
      case 'activity.updatedTask': {
        // Ambiguous - could be anything. Only record if we can infer something.
        // We'll note it but not use it for state reconstruction.
        events.push({
          type: 'updated',
          date,
          timestamp: a.at,
          taskId: a.refId,
          taskTitle: a.label,
          previousStatus: task?.status,
          newStatus: task?.status,
          projectId: task?.projectId ?? null,
        });
        break;
      }
      case 'activity.deletedTask': {
        // No refId in our data, but if we had it we'd record deletion
        break;
      }
    }
  }

  return events.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Reconstruct daily task completion rate from event stream.
 * For each day, calculate: completed tasks / total tasks existing that day.
 * Only uses demonstrable transitions (created, completed, reopened).
 */
export function deriveTasksHistory(
  tasks: Task[],
  activity: Activity[],
  periodDays: number,
  endDate: DateKey = todayKey()
): DailySeries {
  const events = buildTaskEventStream(tasks, activity);
  const startDate = addDays(endDate, -periodDays + 1);

  // Track task states over time
  // For each task, we track: { createdAt, completedAt?, status, projectId }
  const taskStates = new Map<
    string,
    { createdAt: DateKey; completedAt: DateKey | null; status: string; projectId: string | null }
  >();

  // Initialize with tasks that exist at endDate (reconstruct backwards)
  for (const t of tasks) {
    const createdDate = toKey(t.createdAt);
    if (createdDate <= endDate) {
      taskStates.set(t.id, {
        createdAt: createdDate,
        completedAt: t.completedAt ? toKey(t.completedAt) : null,
        status: t.status,
        projectId: t.projectId,
      });
    }
  }

  // Replay events forward from earliest to build daily snapshots
  // But we need to handle the fact that we only know current state
  // Better approach: simulate forward from earliest event

  const earliestEventDate = events.length > 0 ? events[0].date : endDate;
  const simulationStart = earliestEventDate < startDate ? earliestEventDate : startDate;

  // State during simulation
  const simTasks = new Map<
    string,
    { created: boolean; status: string; completedAt: DateKey | null; projectId: string | null }
  >();

  const dailyPoints: HistoricalPoint[] = [];
  const realObservationDates = new Set<DateKey>();

  // Process day by day
  const endDateObj = fromKey(endDate);
  let cursor = new Date(simulationStart + 'T00:00:00');

  while (cursor <= endDateObj) {
    const dayKey = toKey(cursor.getTime());

    // Apply all events for this day
    const dayEvents = events.filter((e) => e.date === dayKey);
    for (const ev of dayEvents) {
      if (ev.type === 'created') {
        simTasks.set(ev.taskId, {
          created: true,
          status: ev.newStatus ?? 'todo',
          completedAt: null,
          projectId: ev.projectId ?? null,
        });
      } else if (ev.type === 'completed') {
        const existing = simTasks.get(ev.taskId);
        if (existing) {
          existing.status = 'done';
          existing.completedAt = dayKey;
        }
      } else if (ev.type === 'reopened') {
        const existing = simTasks.get(ev.taskId);
        if (existing) {
          existing.status = ev.newStatus ?? 'todo';
          existing.completedAt = null;
        }
      } else if (ev.type === 'moved') {
        // Status changed between non-done states - we don't know to what
        // Mark that a change occurred but can't determine new status
        const existing = simTasks.get(ev.taskId);
        if (existing && existing.status !== 'done') {
          // Keep current status but note the event
        }
      }
      // updatedTask is ambiguous - ignore for state reconstruction
      realObservationDates.add(dayKey);
    }

    // Calculate metrics for this day (only for days in our target range)
    if (dayKey >= startDate && dayKey <= endDate) {
      // Count tasks that existed on this day (created on or before this day)
      const existingTasks = Array.from(simTasks.values()).filter(
        (t) => t.created
      );
      const total = existingTasks.length;
      const completed = existingTasks.filter((t) => t.status === 'done').length;

      const isRealObs = realObservationDates.has(dayKey);
      const value = total > 0 ? pct(completed, total) : 0;

      dailyPoints.push({
        date: dayKey,
        value,
        source: 'task',
        label: formatKey(dayKey, { weekday: 'short', day: 'numeric' }),
        title: `${formatKey(dayKey, { weekday: 'long', month: 'short', day: 'numeric' })}: ${value}% (${completed}/${total} tarefas)`,
        isRealObservation: isRealObs,
        totalTasks: total,
        completedTasks: completed,
      });
    }

    cursor = new Date(addDays(toKey(cursor.getTime()), 1) + 'T00:00:00');
  }

  // Identify gaps (days with no real observations between real observations)
  // Use simulation date range, not period range, to detect gaps correctly
  const simStartDate = simulationStart;
  const simEndDate = endDate;
  const realDates = Array.from(realObservationDates).filter(
    (d) => d >= simStartDate && d <= simEndDate
  ).sort();

  const gapRanges: Array<{ start: DateKey; end: DateKey; reason: string }> = [];
  for (let i = 0; i < realDates.length - 1; i++) {
    const diff = diffDays(realDates[i], realDates[i + 1]);
    if (diff > 1) {
      gapRanges.push({
        start: addDays(realDates[i], 1),
        end: addDays(realDates[i + 1], -1),
        reason: 'Sem eventos registados',
      });
    }
  }

  return {
    points: dailyPoints,
    firstRealDate: realDates[0] ?? null,
    lastRealDate: realDates[realDates.length - 1] ?? null,
    hasGaps: gapRanges.length > 0,
    gapRanges,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// PROJECTS HISTORY RECONSTRUCTION
// ─────────────────────────────────────────────────────────────────────────────

interface ProjectTaskEvent {
  date: DateKey;
  timestamp: number;
  projectId: string;
  taskId: string;
  type: 'task_created' | 'task_completed' | 'task_reopened' | 'task_moved' | 'task_updated';
}

/**
 * Build project-task association events from activity.
 * Only tracks verifiable associations.
 */
function buildProjectTaskEvents(
  tasks: Task[],
  activity: Activity[]
): ProjectTaskEvent[] {
  const events: ProjectTaskEvent[] = [];
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  for (const a of activity) {
    if (a.kind !== 'task' || !a.refId) continue;
    const task = taskMap.get(a.refId);
    if (!task) continue;

    const date = toKey(a.at);
    const projectId = task.projectId;

    if (!projectId) continue; // Only track tasks with project association

    switch (a.verb) {
      case 'activity.createdTask':
        events.push({ date, timestamp: a.at, projectId, taskId: a.refId, type: 'task_created' });
        break;
      case 'activity.completedTask':
        events.push({ date, timestamp: a.at, projectId, taskId: a.refId, type: 'task_completed' });
        break;
      case 'activity.reopenedTask':
        events.push({ date, timestamp: a.at, projectId, taskId: a.refId, type: 'task_reopened' });
        break;
      case 'activity.movedTask':
        events.push({ date, timestamp: a.at, projectId, taskId: a.refId, type: 'task_moved' });
        break;
      case 'activity.updatedTask':
        events.push({ date, timestamp: a.at, projectId, taskId: a.refId, type: 'task_updated' });
        break;
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date) || a.timestamp - b.timestamp);
}

/**
 * Derive daily project progress from verifiable task events.
 * Only uses tasks whose project association can be demonstrated at each point.
 */
export function deriveProjectsHistory(
  projects: Project[],
  tasks: Task[],
  activity: Activity[],
  periodDays: number,
  endDate: DateKey = todayKey()
): DailySeries {
  const projectTaskEvents = buildProjectTaskEvents(tasks, activity);
  const startDate = addDays(endDate, -periodDays + 1);

  // Active projects (non-archived, non-completed)
  const activeProjects = projects.filter(
    (p) => !p.archived && p.status !== 'completed'
  );

  // For each active project, simulate task completion over time
  const projectSimulations = new Map<
    string,
    {
      tasks: Map<
        string,
        { created: DateKey | null; completed: DateKey | null; status: string }
      >;
    }
  >();

  for (const p of activeProjects) {
    projectSimulations.set(p.id, { tasks: new Map() });
  }

  const dailyPoints: HistoricalPoint[] = [];
  const realObservationDates = new Set<DateKey>();

  // Determine simulation start date (earliest event or startDate)
  const earliestEventDate = projectTaskEvents.length > 0 ? projectTaskEvents[0].date : startDate;
  const simulationStart = earliestEventDate < startDate ? earliestEventDate : startDate;

  // Process day by day
  let cursor = new Date(simulationStart + 'T00:00:00');
  const endDateObj = fromKey(endDate);

  while (cursor <= endDateObj) {
    const dayKey = toKey(cursor.getTime());

    // Apply events for this day
    const dayEvents = projectTaskEvents.filter((e) => e.date === dayKey);
    for (const ev of dayEvents) {
      const sim = projectSimulations.get(ev.projectId);
      if (!sim) continue;

      const taskState = sim.tasks.get(ev.taskId) ?? {
        created: null,
        completed: null,
        status: 'todo',
      };

      switch (ev.type) {
        case 'task_created':
          taskState.created = dayKey;
          taskState.status = 'todo';
          break;
        case 'task_completed':
          taskState.status = 'done';
          taskState.completed = dayKey;
          break;
        case 'task_reopened':
          taskState.status = 'todo';
          taskState.completed = null;
          break;
        case 'task_moved':
          // Status changed between non-done states
          if (taskState.status !== 'done') {
            taskState.status = 'in_progress'; // Best guess
          }
          break;
        case 'task_updated':
          // Ambiguous - ignore
          break;
      }

      sim.tasks.set(ev.taskId, taskState);
      realObservationDates.add(dayKey);
    }

    // Calculate metrics for this day
    if (dayKey >= startDate && dayKey <= endDate) {
      let totalPercent = 0;
      let projectsWithTasks = 0;
      let totalTasksAll = 0;
      let completedTasksAll = 0;

      for (const [, sim] of projectSimulations) {
        const projectTasks = Array.from(sim.tasks.values()).filter(
          (t) => t.created !== null && t.created! <= dayKey
        );

        if (projectTasks.length === 0) continue;

        projectsWithTasks++;
        const completed = projectTasks.filter((t) => t.status === 'done').length;
        const percent = pct(completed, projectTasks.length);
        totalPercent += percent;
        totalTasksAll += projectTasks.length;
        completedTasksAll += completed;
      }

      const isRealObs = realObservationDates.has(dayKey);
      const value = projectsWithTasks > 0 ? Math.round(totalPercent / projectsWithTasks) : 0;

      dailyPoints.push({
        date: dayKey,
        value,
        source: 'project',
        label: formatKey(dayKey, { weekday: 'short', day: 'numeric' }),
        title: `${formatKey(dayKey, { weekday: 'long', month: 'short', day: 'numeric' })}: ${value}% média (${completedTasksAll}/${totalTasksAll} tarefas em ${projectsWithTasks} projetos)`,
        isRealObservation: isRealObs,
        totalTasks: totalTasksAll,
        completedTasks: completedTasksAll,
      });
    }

    cursor = new Date(addDays(toKey(cursor.getTime()), 1) + 'T00:00:00');
  }

  const realDates = Array.from(realObservationDates)
    .filter((d) => d >= simulationStart && d <= endDate)
    .sort();

  const gapRanges: Array<{ start: DateKey; end: DateKey; reason: string }> = [];
  for (let i = 0; i < realDates.length - 1; i++) {
    const diff = diffDays(realDates[i], realDates[i + 1]);
    if (diff > 1) {
      gapRanges.push({
        start: addDays(realDates[i], 1),
        end: addDays(realDates[i + 1], -1),
        reason: 'Sem eventos de projeto registados',
      });
    }
  }

  return {
    points: dailyPoints,
    firstRealDate: realDates[0] ?? null,
    lastRealDate: realDates[realDates.length - 1] ?? null,
    hasGaps: gapRanges.length > 0,
    gapRanges,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// GOALS HISTORY RECONSTRUCTION
// ─────────────────────────────────────────────────────────────────────────────

interface GoalLogEntry {
  date: DateKey;
  timestamp: number;
  goalId: string;
  goalTitle: string;
  value: number;
  target: number | null; // Target at this point in time (if known)
}

/**
 * Extract goal log entries from goal.log and activity.loggedProgress.
 * Groups by local date, keeping the last entry per day per goal.
 */
function extractGoalLogEntries(goals: Goal[], activity: Activity[]): GoalLogEntry[] {
  const entries: GoalLogEntry[] = [];

  // From goal.log (most reliable - has actual target at time of log)
  for (const g of goals) {
    if (!g.log || g.log.length === 0) continue;

    // Group by local date, keep last entry per day
    const byDate = new Map<DateKey, { timestamp: number; value: number; target: number | null }>();
    for (const log of g.log) {
      const date = toKey(log.at);
      const logTarget = typeof log.target === 'number' && Number.isFinite(log.target) && log.target > 0 ? log.target : null;
      const existing = byDate.get(date);
      if (!existing || log.at > existing.timestamp) {
        byDate.set(date, { timestamp: log.at, value: log.value, target: logTarget });
      }
    }

    for (const [date, { timestamp, value, target }] of byDate) {
      entries.push({
        date,
        timestamp,
        goalId: g.id,
        goalTitle: g.title,
        value,
        target, // Uses recorded target when available; null for legacy entries without target
      });
    }
  }

  // From activity.loggedProgress (supplementary)
  for (const a of activity) {
    if (a.kind !== 'goal' || !a.refId || a.verb !== 'activity.loggedProgress') continue;

    const goal = goals.find((g) => g.id === a.refId);
    if (!goal) continue;

    const date = toKey(a.at);
    // Parse value from label like "Exames Passados. · 2/7 Exames Passados"
    const match = a.label.match(/(\d+)\/(\d+)/);
    if (match) {
      const value = parseInt(match[1], 10);
      const target = parseInt(match[2], 10);

      // Check if we already have an entry for this goal/date from goal.log
      const existing = entries.find((e) => e.goalId === goal.id && e.date === date);
      // Prefer activity entries (which have explicit targets) over goal.log entries (which don't)
      // Also prefer newer timestamps
      if (!existing || a.at > existing.timestamp || (existing.target === null && target !== null)) {
        entries.push({
          date,
          timestamp: a.at,
          goalId: goal.id,
          goalTitle: goal.title,
          value,
          target, // This target is from the activity label - more historically accurate
        });
      }
    }
  }

  // Also check activity.updatedGoal, activity.setGoal, activity.achievedGoal for target changes
  for (const a of activity) {
    if (a.kind !== 'goal' || !a.refId) continue;
    if (!['activity.updatedGoal', 'activity.setGoal', 'activity.achievedGoal'].includes(a.verb)) continue;

    const goal = goals.find((g) => g.id === a.refId);
    if (!goal) continue;

    // These activities might indicate target changes, but we don't have the details
    // We'll note the date as having a potential target change
    void toKey(a.at);
  }

  return entries.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Derive daily goals progress from real goal log entries.
 * Only calculates percentage when target is known for that point in time.
 * Does NOT apply current target to historical points.
 */
export function deriveGoalsHistory(
  goals: Goal[],
  activity: Activity[],
  periodDays: number,
  endDate: DateKey = todayKey()
): DailySeries {
  const logEntries = extractGoalLogEntries(goals, activity);
  const startDate = addDays(endDate, -periodDays + 1);

  // For each goal, build daily series
  const goalSeries = new Map<string, Map<DateKey, { value: number; target: number | null }>>();

  for (const entry of logEntries) {
    if (!goalSeries.has(entry.goalId)) {
      goalSeries.set(entry.goalId, new Map());
    }
    // Only set if we have a target (for percentage calculation)
    if (entry.target !== null && entry.target > 0) {
      goalSeries.get(entry.goalId)!.set(entry.date, {
        value: entry.value,
        target: entry.target,
      });
    }
  }

  const dailyPoints: HistoricalPoint[] = [];
  const realObservationDates = new Set<DateKey>();

  // Determine simulation start date (earliest log entry or startDate)
  const earliestLogDate = logEntries.length > 0 ? logEntries[0].date : startDate;
  const simulationStart = earliestLogDate < startDate ? earliestLogDate : startDate;

  // Process day by day
  let cursor = new Date(simulationStart + 'T00:00:00');
  const endDateObj = fromKey(endDate);

  // Track last known value per goal (for continuity when no new log)
  const lastKnown = new Map<string, { value: number; target: number; date: DateKey }>();

  while (cursor <= endDateObj) {
    const dayKey = toKey(cursor.getTime());

    // Update last known from log entries for this day
    for (const entry of logEntries.filter((e) => e.date === dayKey)) {
      if (entry.target !== null && entry.target > 0) {
        lastKnown.set(entry.goalId, {
          value: entry.value,
          target: entry.target,
          date: dayKey,
        });
        realObservationDates.add(dayKey);
      }
    }

    // Calculate aggregate for this day
    if (dayKey >= startDate && dayKey <= endDate) {
      let totalPercent = 0;
      let goalsWithKnownTarget = 0;
      let totalCurrent = 0;
      let totalTarget = 0;

      for (const g of goals) {
        const known = lastKnown.get(g.id);
        if (known && known.date <= dayKey && known.target !== null && known.target > 0) {
          // Use the last known value with its target (only if target is known and valid)
          const pctVal = Math.min(100, Math.round((known.value / known.target) * 100));
          totalPercent += pctVal;
          goalsWithKnownTarget++;
          totalCurrent += known.value;
          totalTarget += known.target;
        } else if (g.target > 0) {
          // Fallback: use current target only if we have no historical target info
          // But only for goals that existed at this time
          const createdDate = toKey(g.createdAt);
          if (createdDate <= dayKey) {
            const pctVal = Math.min(100, Math.round((g.current / g.target) * 100));
            // Only use current state as fallback if it's the last day or we have no history
            // This is a design choice - we could also show gaps
            if (dayKey === endDate) {
              totalPercent += pctVal;
              goalsWithKnownTarget++;
              totalCurrent += g.current;
              totalTarget += g.target;
            }
          }
        }
      }

      const isRealObs = realObservationDates.has(dayKey);
      const value = goalsWithKnownTarget > 0 ? Math.round(totalPercent / goalsWithKnownTarget) : 0;

      dailyPoints.push({
        date: dayKey,
        value,
        source: 'goal',
        label: formatKey(dayKey, { weekday: 'short', day: 'numeric' }),
        title: `${formatKey(dayKey, { weekday: 'long', month: 'short', day: 'numeric' })}: ${value}% média (${goalsWithKnownTarget} objetivos com alvo conhecido)`,
        isRealObservation: isRealObs,
        target: totalTarget > 0 ? totalTarget : undefined,
      });
    }

    cursor = new Date(addDays(toKey(cursor.getTime()), 1) + 'T00:00:00');
  }

  const realDates = Array.from(realObservationDates)
    .filter((d) => d >= simulationStart && d <= endDate)
    .sort();

  const gapRanges: Array<{ start: DateKey; end: DateKey; reason: string }> = [];
  for (let i = 0; i < realDates.length - 1; i++) {
    const diff = diffDays(realDates[i], realDates[i + 1]);
    if (diff > 1) {
      gapRanges.push({
        start: addDays(realDates[i], 1),
        end: addDays(realDates[i + 1], -1),
        reason: 'Sem registos de progresso de objetivos',
      });
    }
  }

  return {
    points: dailyPoints,
    firstRealDate: realDates[0] ?? null,
    lastRealDate: realDates[realDates.length - 1] ?? null,
    hasGaps: gapRanges.length > 0,
    gapRanges,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// OVERALL HISTORY RECONSTRUCTION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Derive overall performance from the three dimension histories.
 * Only averages dimensions that have real data for each day.
 * Requires at least 2 dimensions with known values.
 */
export function deriveOverallHistory(
  tasksHistory: DailySeries,
  projectsHistory: DailySeries,
  goalsHistory: DailySeries,
  periodDays: number,
  endDate: DateKey = todayKey()
): DailySeries {
  const startDate = addDays(endDate, -periodDays + 1);

  // Align points by date
  const tasksByDate = new Map(tasksHistory.points.map((p) => [p.date, p]));
  const projectsByDate = new Map(projectsHistory.points.map((p) => [p.date, p]));
  const goalsByDate = new Map(goalsHistory.points.map((p) => [p.date, p]));

  const dailyPoints: HistoricalPoint[] = [];
  const realObservationDates = new Set<DateKey>();

  let cursor = new Date(startDate + 'T00:00:00');
  const endDateObj = fromKey(endDate);

  while (cursor <= endDateObj) {
    const dayKey = toKey(cursor.getTime());

    const t = tasksByDate.get(dayKey);
    const p = projectsByDate.get(dayKey);
    const g = goalsByDate.get(dayKey);

    const available: number[] = [];
    const sources: string[] = [];

    if (t && t.totalTasks !== undefined && t.totalTasks > 0) {
      available.push(t.value);
      sources.push('tasks');
    }
    if (p && p.totalTasks !== undefined && p.totalTasks > 0) {
      available.push(p.value);
      sources.push('projects');
    }
    if (g && g.target !== undefined && g.target > 0) {
      available.push(g.value);
      sources.push('goals');
    }

    const isRealObs = (t?.isRealObservation ?? false) || (p?.isRealObservation ?? false) || (g?.isRealObservation ?? false);
    if (isRealObs) realObservationDates.add(dayKey);

    const value = available.length >= 2 ? Math.round(available.reduce((a, b) => a + b, 0) / available.length) : 0;

    dailyPoints.push({
      date: dayKey,
      value,
      source: 'overall',
      label: formatKey(dayKey, { weekday: 'short', day: 'numeric' }),
      title: `${formatKey(dayKey, { weekday: 'long', month: 'short', day: 'numeric' })}: ${value}% (média de ${available.length} dimensões: ${sources.join(', ')})`,
      isRealObservation: isRealObs,
    });

    cursor = new Date(addDays(toKey(cursor.getTime()), 1) + 'T00:00:00');
  }

  const realDates = Array.from(realObservationDates)
    .filter((d) => d >= startDate && d <= endDate)
    .sort();

  const gapRanges: Array<{ start: DateKey; end: DateKey; reason: string }> = [];
  for (let i = 0; i < realDates.length - 1; i++) {
    const diff = diffDays(realDates[i], realDates[i + 1]);
    if (diff > 1) {
      gapRanges.push({
        start: addDays(realDates[i], 1),
        end: addDays(realDates[i + 1], -1),
        reason: 'Dados insuficientes em múltiplas dimensões',
      });
    }
  }

  return {
    points: dailyPoints,
    firstRealDate: realDates[0] ?? null,
    lastRealDate: realDates[realDates.length - 1] ?? null,
    hasGaps: gapRanges.length > 0,
    gapRanges,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN ENTRY POINT: Derive all histories at once
// ─────────────────────────────────────────────────────────────────────────────

export type PerformancePeriod = '7D' | '30D' | '90D' | '1Y';

export interface PeriodOption {
  key: PerformancePeriod;
  days: number;
  label: string;
}

export const PERIOD_OPTIONS: PeriodOption[] = [
  { key: '7D', days: 7, label: '7D' },
  { key: '30D', days: 30, label: '30D' },
  { key: '90D', days: 90, label: '90D' },
  { key: '1Y', days: 365, label: '1Y' },
];

export function getPeriodDays(period: PerformancePeriod | 'ALL'): number {
  if (period === 'ALL') return 3650;
  const opt = PERIOD_OPTIONS.find((p) => p.key === period);
  return opt?.days ?? 30;
}

export function deriveAllHistories(
  data: AppData,
  period: PerformancePeriod | 'ALL',
  endDate: DateKey = todayKey()
): DerivedHistory {
  const days = period === 'ALL' ? 3650 : getPeriodDays(period);

  const tasksHistory = deriveTasksHistory(data.tasks, data.activity, days, endDate);
  const projectsHistory = deriveProjectsHistory(data.projects, data.tasks, data.activity, days, endDate);
  const goalsHistory = deriveGoalsHistory(data.goals, data.activity, days, endDate);
  const overallHistory = deriveOverallHistory(tasksHistory, projectsHistory, goalsHistory, days, endDate);

  return {
    tasks: tasksHistory,
    projects: projectsHistory,
    goals: goalsHistory,
    overall: overallHistory,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Convert derived history to chart data format (compatible with existing charts)
// ─────────────────────────────────────────────────────────────────────────────

export interface ChartDatum {
  key: DateKey;
  label: string;
  value: number;
  title: string;
  isRealObservation: boolean;
}

export function historyToChartData(series: DailySeries): ChartDatum[] {
  return series.points.map((p) => ({
    key: p.date,
    label: p.label,
    value: p.value,
    title: p.title,
    isRealObservation: p.isRealObservation,
  }));
}