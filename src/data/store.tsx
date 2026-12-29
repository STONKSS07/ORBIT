/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { uid } from '../lib/id';
import { KEYS, kvGet, kvSet, kvSetMany, requestPersistence, idbStatus } from './db';
import { validateData } from './schema';
import { proactiveManager } from '../intelligence/proactive';
import { deleteAsset } from '../graphics3d/asset-storage';
import { todayKey } from '../lib/date';
import { getPerformanceMetrics, type PerformanceSnapshot } from './selectors';
import { reconstructPreSnapshotGlobalSnapshots } from './goalProgress';
import {
  emptyData,
  type Activity,
  type ActivityKind,
  type AppData,
  type FocusSession,
  type Goal,
  type GoalGlobalSnapshot,
  type GoalGlobalSnapshotReason,
  type Memory,
  type MemoryEntityRef,
  type MemoryTombstone,
  type Note,
  type Project,
  type RecurringTask as RecurringTaskType,
  type OccurrenceStatus,
  type Settings,
  type Task,
  type TaskStatus,
} from './types';
import {
  approveMemorySuggestion,
  archiveMemory as archiveMemoryRecord,
  clearAllMemories as clearAllMemoryRecords,
  createManualMemory,
  deleteMemory as deleteMemoryRecord,
  proposeMemorySuggestion,
  rejectMemorySuggestion,
  restoreMemory as restoreMemoryRecord,
  touchMemoryAccess as touchMemoryAccessRecord,
  updateMemory as updateMemoryRecord,
  type ManualMemoryInput,
  type MemoryEditableFields,
  type SuggestedMemoryInput,
} from '../memory';

// ───────────────────────── Reducer (pure) ─────────────────────────

export type Action =
  | { type: 'hydrate'; data: AppData }
  | { type: 'task/upsert'; task: Task; activity?: Activity }
  | { type: 'task/delete'; id: string; activity?: Activity }
  | { type: 'project/upsert'; project: Project; activity?: Activity }
  | { type: 'project/delete'; id: string; deleteTasks: boolean; activity?: Activity }
  | { type: 'note/upsert'; note: Note; activity?: Activity }
  | { type: 'note/delete'; id: string; activity?: Activity }
  | { type: 'goal/upsert'; goal: Goal; activity?: Activity }
  | { type: 'goal/delete'; id: string; activity?: Activity }
  | { type: 'focus/record'; session: FocusSession; activity?: Activity }
  | { type: 'settings'; patch: Partial<Settings> }
  | { type: 'data/replace'; data: AppData; activity?: Activity }
  | { type: 'recurring/upsert'; task: RecurringTaskType; activity?: Activity }
  | { type: 'recurring/delete'; id: string; activity?: Activity }
  | { type: 'recurring/updateOccurrence'; id: string; date: string; status: OccurrenceStatus; completedAt?: number; activity?: Activity }
  | { type: 'project/setModelBrightness'; id: string; brightness: number }
  | { type: 'performance/collect'; snapshot: PerformanceSnapshot }
  | { type: 'memory/set'; memories: Memory[]; memoryTombstones: MemoryTombstone[] };

const MAX_ACTIVITY = 300;
const MAX_GOAL_GLOBAL_HISTORY = 500;
const COALESCE_MS = 10 * 60_000;

function computeGoalGlobalSnapshot(
  goals: Goal[],
  at: number,
  reason: GoalGlobalSnapshotReason,
  goalId?: string,
): GoalGlobalSnapshot {
  const goalsCount = goals.length;
  if (goalsCount === 0) {
    return { at, avgPercent: null, goalsCount: 0, completedCount: 0, reason, goalId };
  }
  let sumPct = 0;
  let completedCount = 0;
  for (const g of goals) {
    const pct = g.target <= 0 ? 0 : Math.max(0, Math.min(100, Math.round((g.current / g.target) * 100)));
    sumPct += pct;
    if (g.current >= g.target) completedCount++;
  }
  return {
    at,
    avgPercent: Math.round(sumPct / goalsCount),
    goalsCount,
    completedCount,
    reason,
    goalId,
  };
}

function appendGoalGlobalSnapshot(
  list: GoalGlobalSnapshot[] | undefined,
  snap: GoalGlobalSnapshot,
): GoalGlobalSnapshot[] {
  const prev = Array.isArray(list) ? list : [];
  const last = prev[prev.length - 1];
  if (last && last.at === snap.at) {
    return [...prev.slice(0, -1), snap].slice(-MAX_GOAL_GLOBAL_HISTORY);
  }
  return [...prev, snap].sort((a, b) => a.at - b.at).slice(-MAX_GOAL_GLOBAL_HISTORY);
}

function pushActivity(list: Activity[], a?: Activity): Activity[] {
  if (!a) return list;
  const last = list[0];
  // Coalesce rapid repeated edits of the same item (e.g. note autosave).
  if (last && last.refId && last.refId === a.refId && last.verb === a.verb && a.at - last.at < COALESCE_MS) {
    return [a, ...list.slice(1)];
  }
  return [a, ...list].slice(0, MAX_ACTIVITY);
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

function clearDeletedEntityRefs(
  memories: Memory[],
  shouldClear: (ref: MemoryEntityRef) => boolean,
): Memory[] {
  let changed = false;
  const next = memories.map((m) => {
    if (m.entityRef && shouldClear(m.entityRef)) {
      changed = true;
      return { ...m, entityRef: null };
    }
    return m;
  });
  return changed ? next : memories;
}

export function reducer(state: AppData, action: Action): AppData {
  switch (action.type) {
    case 'hydrate':
      return action.data;
    case 'task/upsert':
      return { ...state, tasks: upsert(state.tasks, action.task), activity: pushActivity(state.activity, action.activity) };
    case 'task/delete':
      return {
        ...state,
        tasks: state.tasks.filter((t) => t.id !== action.id),
        focusSessions: state.focusSessions.map((s) => (s.taskId === action.id ? { ...s, taskId: null } : s)),
        memories: clearDeletedEntityRefs(state.memories, (ref) => ref.kind === 'task' && ref.id === action.id),
        activity: pushActivity(state.activity, action.activity),
      };
    case 'project/upsert':
      return { ...state, projects: upsert(state.projects, action.project), activity: pushActivity(state.activity, action.activity) };
    case 'project/delete': {
      const removedTaskIds = action.deleteTasks
        ? new Set(state.tasks.filter((t) => t.projectId === action.id).map((t) => t.id))
        : null;
      const tasks = action.deleteTasks
        ? state.tasks.filter((t) => t.projectId !== action.id)
        : state.tasks.map((t) => (t.projectId === action.id ? { ...t, projectId: null, updatedAt: Date.now() } : t));
      return {
        ...state,
        projects: state.projects.filter((p) => p.id !== action.id),
        tasks,
        memories: clearDeletedEntityRefs(
          state.memories,
          (ref) =>
            (ref.kind === 'project' && ref.id === action.id) ||
            (removedTaskIds !== null && ref.kind === 'task' && removedTaskIds.has(ref.id)),
        ),
        activity: pushActivity(state.activity, action.activity),
      };
    }
    case 'project/setModelBrightness': {
      const p = state.projects.find((x) => x.id === action.id);
      if (!p) return state;
      const brightness = Math.min(200, Math.max(50, action.brightness));
      const next = { ...p, modelBrightness: brightness, updatedAt: Date.now() };
      return { ...state, projects: upsert(state.projects, next) };
    }
    case 'note/upsert':
      return { ...state, notes: upsert(state.notes, action.note), activity: pushActivity(state.activity, action.activity) };
    case 'note/delete':
      return {
        ...state,
        notes: state.notes.filter((n) => n.id !== action.id),
        memories: clearDeletedEntityRefs(state.memories, (ref) => ref.kind === 'note' && ref.id === action.id),
        activity: pushActivity(state.activity, action.activity),
      };
    case 'goal/upsert': {
      const prevGoal = state.goals.find((g) => g.id === action.goal.id);
      const nextGoals = upsert(state.goals, action.goal);
      let nextGlobalHistory = state.goalGlobalHistory;
      let reason: GoalGlobalSnapshotReason | null = null;
      if (!prevGoal) reason = 'created';
      else if (prevGoal.current !== action.goal.current) reason = 'progress';
      else if (prevGoal.target !== action.goal.target) reason = 'updated';
      if (reason) {
        const at = Number.isFinite(action.goal.updatedAt) && action.goal.updatedAt > 0 ? action.goal.updatedAt : Date.now();
        nextGlobalHistory = appendGoalGlobalSnapshot(
          state.goalGlobalHistory,
          computeGoalGlobalSnapshot(nextGoals, at, reason, action.goal.id),
        );
      }
      return {
        ...state,
        goals: nextGoals,
        goalGlobalHistory: nextGlobalHistory,
        activity: pushActivity(state.activity, action.activity),
      };
    }
    case 'goal/delete': {
      const existed = state.goals.some((g) => g.id === action.id);
      const nextGoals = state.goals.filter((g) => g.id !== action.id);
      let nextGlobalHistory = state.goalGlobalHistory;
      if (existed) {
        const existingSnaps = Array.isArray(state.goalGlobalHistory) ? state.goalGlobalHistory : [];
        const firstSnapshotAt =
          existingSnaps.length > 0 ? Math.min(...existingSnaps.map((s) => s.at)) : Infinity;
        const preserved = reconstructPreSnapshotGlobalSnapshots(state.goals, firstSnapshotAt);
        const baseHistory =
          preserved.length > 0
            ? [...preserved, ...existingSnaps]
                .sort((a, b) => a.at - b.at)
                .slice(-MAX_GOAL_GLOBAL_HISTORY)
            : existingSnaps;
        nextGlobalHistory = appendGoalGlobalSnapshot(
          baseHistory,
          computeGoalGlobalSnapshot(nextGoals, action.activity?.at ?? Date.now(), 'deleted', action.id),
        );
      }
      return {
        ...state,
        goals: nextGoals,
        goalGlobalHistory: nextGlobalHistory,
        memories: clearDeletedEntityRefs(state.memories, (ref) => ref.kind === 'goal' && ref.id === action.id),
        activity: pushActivity(state.activity, action.activity),
      };
    }
    case 'focus/record':
      if (state.focusSessions.some((s) => s.id === action.session.id)) return state; // idempotent
      return {
        ...state,
        focusSessions: [...state.focusSessions, action.session],
        activity: pushActivity(state.activity, action.activity),
      };
    case 'settings':
      return { ...state, settings: { ...state.settings, ...action.patch } };
    case 'data/replace':
      return { ...action.data, activity: pushActivity(action.data.activity, action.activity) };
    case 'recurring/upsert':
      return { ...state, recurringTasks: upsert(state.recurringTasks, action.task), activity: pushActivity(state.activity, action.activity) };
    case 'recurring/delete':
      return {
        ...state,
        recurringTasks: state.recurringTasks.filter((rt) => rt.id !== action.id),
        memories: clearDeletedEntityRefs(state.memories, (ref) => ref.kind === 'recurring_task' && ref.id === action.id),
        activity: pushActivity(state.activity, action.activity),
      };
    case 'recurring/updateOccurrence': {
      const rt = state.recurringTasks.find((r) => r.id === action.id);
      if (!rt) return state;
      const next = { ...rt, updatedAt: Date.now() };
      next.occurrences = { ...rt.occurrences, [action.date]: action.status };
      if (action.completedAt !== undefined) next.completedAt = { ...rt.completedAt, [action.date]: action.completedAt };
      else if (action.status !== 'completed') delete next.completedAt[action.date];
      return { ...state, recurringTasks: upsert(state.recurringTasks, next), activity: pushActivity(state.activity, action.activity) };
    }
    case 'performance/collect': {
      const existing = state.performanceHistory.find((s) => s.date === action.snapshot.date);
      if (existing) {
        const updated = state.performanceHistory.map((s) =>
          s.date === action.snapshot.date ? action.snapshot : s
        );
        return { ...state, performanceHistory: updated };
      }
      const nextHistory = [...state.performanceHistory, action.snapshot]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-365);
      return { ...state, performanceHistory: nextHistory };
    }
    case 'memory/set':
      return {
        ...state,
        memories: action.memories,
        memoryTombstones: action.memoryTombstones,
      };
    default:
      return state;
  }
}

// ───────────────────────── Action creators ─────────────────────────

const act = (kind: ActivityKind, verbKey: string, label: string, refId: string | null = null): Activity => ({
  id: uid('a_'),
  kind,
  verb: verbKey,
  label,
  refId,
  at: Date.now(),
});

export type TaskInput = Pick<Task, 'title' | 'description' | 'priority' | 'dueDate' | 'projectId'> & { status?: TaskStatus };
export type ProjectInput = Pick<Project, 'name' | 'description' | 'status' | 'priority' | 'startDate' | 'deadline' | 'modelAssetId'>;
export type NoteInput = Pick<Note, 'title' | 'content' | 'tags' | 'pinned'>;
export type GoalInput = Pick<Goal, 'title' | 'description' | 'targetDate' | 'target' | 'current' | 'unit'>;
export type RecurringTaskInput = Pick<RecurringTaskType, 'title' | 'description' | 'priority' | 'projectId' | 'freq' | 'weekDays' | 'monthDay' | 'startDate' | 'endDate' | 'status'>;

function createActions(dispatch: React.Dispatch<Action>, get: () => AppData) {
  const findTask = (id: string) => get().tasks.find((t) => t.id === id);
  const findRecurring = (id: string) => get().recurringTasks.find((rt) => rt.id === id);
  return {
    addTask(input: TaskInput): Task {
      const now = Date.now();
      const status = input.status ?? 'todo';
      const task: Task = {
        id: uid('t_'),
        ...input,
        title: input.title.trim(),
        description: input.description.trim(),
        status,
        createdAt: now,
        updatedAt: now,
        completedAt: status === 'done' ? now : null,
      };
      dispatch({ type: 'task/upsert', task, activity: act('task', 'activity.createdTask', task.title, task.id) });
      return task;
    },
    updateTask(id: string, patch: Partial<TaskInput>) {
      const t = findTask(id);
      if (!t) return;
      const next: Task = { ...t, ...patch, updatedAt: Date.now() };
      if (patch.title !== undefined) next.title = patch.title.trim();
      if (patch.description !== undefined) next.description = patch.description.trim();
      if (patch.status && patch.status !== t.status) next.completedAt = patch.status === 'done' ? Date.now() : null;
      dispatch({ type: 'task/upsert', task: next, activity: act('task', 'activity.updatedTask', next.title, id) });
    },
    setTaskStatus(id: string, status: TaskStatus) {
      const t = findTask(id);
      if (!t || t.status === status) return;
      const now = Date.now();
      const task: Task = { ...t, status, updatedAt: now, completedAt: status === 'done' ? now : null };
      const verbKey = status === 'done' ? 'activity.completedTask' : t.status === 'done' ? 'activity.reopenedTask' : 'activity.movedTask';
      dispatch({ type: 'task/upsert', task, activity: act('task', verbKey, t.title, id) });
    },
    toggleTask(id: string) {
      const t = findTask(id);
      if (t) this.setTaskStatus(id, t.status === 'done' ? 'todo' : 'done');
    },
    deleteTask(id: string) {
      const t = findTask(id);
      if (!t) return;
      dispatch({ type: 'task/delete', id, activity: act('task', 'activity.deletedTask', t.title) });
    },

    addProject(input: ProjectInput): Project {
      const now = Date.now();
      const project: Project = { id: uid('p_'), ...input, name: input.name.trim(), archived: false, createdAt: now, updatedAt: now };
      dispatch({ type: 'project/upsert', project, activity: act('project', 'activity.createdProject', project.name, project.id) });
      return project;
    },
    updateProject(id: string, patch: Partial<ProjectInput & { archived: boolean }>) {
      const p = get().projects.find((x) => x.id === id);
      if (!p) return;
      const oldAssetId = p.modelAssetId ?? null;
      const project = { ...p, ...patch, updatedAt: Date.now() };
      if (patch.name !== undefined) project.name = patch.name.trim();
      const verbKey = patch.archived === true ? 'activity.archivedProject' : patch.archived === false ? 'activity.restoredProject' : 'activity.updatedProject';
      dispatch({ type: 'project/upsert', project, activity: act('project', verbKey, project.name, id) });
      const newAssetId = patch.modelAssetId === undefined ? project.modelAssetId : (patch.modelAssetId ?? null);
      if (oldAssetId && oldAssetId !== newAssetId) {
        const stillReferenced = get().projects.some((x) => x.id !== id && x.modelAssetId === oldAssetId);
        if (!stillReferenced) {
          void deleteAsset(oldAssetId).catch(() => {
            /* preserve stability; orphan is left for later reference audit */
          });
        }
      }
    },
    deleteProject(id: string, deleteTasks: boolean) {
      const p = get().projects.find((x) => x.id === id);
      if (!p) return;
      const assetId = p.modelAssetId ?? null;
      dispatch({ type: 'project/delete', id, deleteTasks, activity: act('project', 'activity.deletedProject', p.name) });
      if (assetId) {
        const stillReferenced = get().projects.some((x) => x.modelAssetId === assetId);
        if (!stillReferenced) {
          void deleteAsset(assetId).catch(() => {
            /* preserve stability; orphan is left for later reference audit */
          });
        }
      }
    },

    setModelBrightness(id: string, brightness: number) {
      dispatch({ type: 'project/setModelBrightness', id, brightness });
    },

    addNote(input?: Partial<NoteInput>): Note {
      const now = Date.now();
      const note: Note = { id: uid('n_'), title: '', content: '', tags: [], pinned: false, ...input, createdAt: now, updatedAt: now };
      dispatch({ type: 'note/upsert', note, activity: act('note', 'activity.createdNote', note.title || 'Untitled note', note.id) });
      return note;
    },
    updateNote(id: string, patch: Partial<NoteInput>, { silent = false } = {}) {
      const n = get().notes.find((x) => x.id === id);
      if (!n) return;
      const note = { ...n, ...patch, updatedAt: Date.now() };
      dispatch({ type: 'note/upsert', note, activity: silent ? undefined : act('note', 'activity.editedNote', note.title || 'Untitled note', id) });
    },
    deleteNote(id: string) {
      const n = get().notes.find((x) => x.id === id);
      if (!n) return;
      dispatch({ type: 'note/delete', id, activity: act('note', 'activity.deletedNote', n.title || 'Untitled note') });
    },

    addGoal(input: GoalInput): Goal {
      const now = Date.now();
      const goal: Goal = {
        id: uid('g_'),
        ...input,
        title: input.title.trim(),
        createdAt: now,
        updatedAt: now,
        completedAt: input.current >= input.target ? now : null,
        log: input.current > 0 ? [{ at: now, value: input.current, target: input.target }] : [],
      };
      dispatch({ type: 'goal/upsert', goal, activity: act('goal', 'activity.setGoal', goal.title, goal.id) });
      return goal;
    },
    updateGoal(id: string, patch: Partial<GoalInput>) {
      const g = get().goals.find((x) => x.id === id);
      if (!g) return;
      const now = Date.now();
      const goal: Goal = { ...g, ...patch, updatedAt: now };
      if (patch.current !== undefined && patch.current !== g.current) goal.log = [...g.log, { at: now, value: patch.current, target: goal.target }].slice(-200);
      goal.completedAt = goal.current >= goal.target ? (g.completedAt ?? now) : null;
      dispatch({ type: 'goal/upsert', goal, activity: act('goal', 'activity.updatedGoal', goal.title, id) });
    },
    setGoalProgress(id: string, value: number) {
      const g = get().goals.find((x) => x.id === id);
      if (!g) return;
      const v = Math.max(0, Math.round(value * 100) / 100);
      if (v === g.current) return;
      const now = Date.now();
      const reached = v >= g.target && g.current < g.target;
      const goal: Goal = {
        ...g,
        current: v,
        updatedAt: now,
        completedAt: v >= g.target ? (g.completedAt ?? now) : null,
        log: [...g.log, { at: now, value: v, target: g.target }].slice(-200),
      };
      dispatch({
        type: 'goal/upsert',
        goal,
        activity: act('goal', reached ? 'activity.achievedGoal' : 'activity.loggedProgress', `${g.title} · ${v}/${g.target} ${g.unit}`.trim(), id),
      });
    },
    deleteGoal(id: string) {
      const g = get().goals.find((x) => x.id === id);
      if (!g) return;
      dispatch({ type: 'goal/delete', id, activity: act('goal', 'activity.deletedGoal', g.title) });
    },

    recordFocus(session: FocusSession) {
      const task = session.taskId ? findTask(session.taskId) : undefined;
      const label = `${Math.round(session.durationMs / 60_000)} min ${session.mode === 'focus' ? 'focus' : 'break'}${task ? ` · ${task.title}` : ''}`;
      dispatch({
        type: 'focus/record',
        session,
        activity: session.mode === 'focus' ? act('focus', 'activity.completedFocusSession', label, session.id) : undefined,
      });
    },

    updateSettings(patch: Partial<Settings>) {
      dispatch({ type: 'settings', patch });
    },

    addRecurringTask(input: RecurringTaskInput): RecurringTaskType {
      const now = Date.now();
      const rt: RecurringTaskType = {
        id: uid('rt_'),
        ...input,
        title: input.title.trim(),
        description: input.description.trim(),
        weekDays: input.weekDays ?? [],
        monthDay: input.monthDay ?? null,
        endDate: input.endDate ?? null,
        status: input.status ?? 'active',
        createdAt: now,
        updatedAt: now,
        occurrences: {},
        completedAt: {},
      };
      dispatch({ type: 'recurring/upsert', task: rt, activity: act('task', 'activity.createdTask', rt.title, rt.id) });
      return rt;
    },
    updateRecurringTask(id: string, patch: Partial<RecurringTaskInput>) {
      const rt = findRecurring(id);
      if (!rt) return;
      const next: RecurringTaskType = { ...rt, ...patch, updatedAt: Date.now() };
      if (patch.title !== undefined) next.title = patch.title.trim();
      if (patch.description !== undefined) next.description = patch.description.trim();
      dispatch({ type: 'recurring/upsert', task: next, activity: act('task', 'activity.updatedTask', next.title, id) });
    },
    setRecurringStatus(id: string, status: RecurringTaskType['status']) {
      const rt = findRecurring(id);
      if (!rt || rt.status === status) return;
      const next: RecurringTaskType = { ...rt, status, updatedAt: Date.now() };
      dispatch({ type: 'recurring/upsert', task: next, activity: act('task', 'activity.updatedTask', rt.title, id) });
    },
    deleteRecurringTask(id: string) {
      const rt = findRecurring(id);
      if (!rt) return;
      // Clear proactive notifications related to this recurring series.
      for (const n of proactiveManager.getAllNotifications()) {
        if (n.related.recurringTasks.includes(id)) {
          proactiveManager.dismiss(n.id);
        }
      }
      dispatch({ type: 'recurring/delete', id, activity: act('task', 'activity.deletedTask', rt.title) });
    },
    updateOccurrence(id: string, date: string, status: OccurrenceStatus) {
      const rt = findRecurring(id);
      if (!rt) return;
      const now = Date.now();
      const completedAt = status === 'completed' ? now : undefined;
      dispatch({ type: 'recurring/updateOccurrence', id, date, status, completedAt, activity: act('task', status === 'completed' ? 'activity.completedTask' : 'activity.updatedTask', rt.title, id) });
    },
    collectPerformanceSnapshot() {
      const state = get();
      const metrics = getPerformanceMetrics({ tasks: state.tasks, projects: state.projects, goals: state.goals });
      const today = todayKey();
      const snapshot: PerformanceSnapshot = {
        date: today,
        tasksScore: metrics.tasks.score,
        projectsScore: metrics.projects.score,
        goalsScore: metrics.goals.score,
        overallScore: metrics.overall.score,
        tasksTotal: metrics.tasks.total,
        tasksDone: metrics.tasks.completed,
        tasksInProgress: metrics.tasks.inProgress,
        projectsEligible: metrics.projects.eligibleCount,
        projectsDone: metrics.projects.completedCount,
        projectsTotalTasks: metrics.projects.totalTasks,
        projectsDoneTasks: metrics.projects.completedTasks,
        goalsCount: metrics.goals.count,
        goalsCompleted: metrics.goals.completedCount,
        goalsAvgProgress: metrics.goals.avgProgress,
        dimensionsAvailable: metrics.overall.dimensionsAvailable,
      };
      dispatch({ type: 'performance/collect', snapshot });
    },

    // ───── Persistent Memory actions (delegated to src/memory/service.ts) ─────
    addMemory(input: ManualMemoryInput): Memory {
      const res = createManualMemory(get(), input);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
      return res.memory;
    },
    proposeMemory(input: SuggestedMemoryInput): Memory {
      const res = proposeMemorySuggestion(get(), input);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
      return res.memory;
    },
    updateMemory(id: string, patch: Partial<MemoryEditableFields>): Memory {
      const res = updateMemoryRecord(get(), id, patch);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
      return res.memory;
    },
    approveMemory(id: string, patch?: Partial<MemoryEditableFields>): Memory {
      const res = approveMemorySuggestion(get(), id, patch);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
      return res.memory;
    },
    rejectMemory(id: string): void {
      const res = rejectMemorySuggestion(get(), id);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
    },
    archiveMemory(id: string): Memory {
      const res = archiveMemoryRecord(get(), id);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
      return res.memory;
    },
    restoreMemory(id: string): Memory {
      const res = restoreMemoryRecord(get(), id);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
      return res.memory;
    },
    deleteMemory(id: string): void {
      const res = deleteMemoryRecord(get(), id);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
    },
    clearAllMemories(): number {
      const res = clearAllMemoryRecords(get());
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
      return res.removedCount;
    },
    touchMemoryAccess(id: string): void {
      const res = touchMemoryAccessRecord(get(), id);
      dispatch({ type: 'memory/set', memories: res.memories, memoryTombstones: res.memoryTombstones });
    },
  };
}

export type Actions = ReturnType<typeof createActions>;

// ───────────────────────── Provider ─────────────────────────

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface StoreValue {
  data: AppData;
  ready: boolean;
  loadError: string | null;
  actions: Actions;
  /** Replace everything (import / reset / sample). Current data is backed up first. */
  replaceAll: (data: AppData) => Promise<void>;
  restoreBackup: () => Promise<boolean>;
  getBackupInfo: () => Promise<{ savedAt: number; counts: Record<string, number> } | null>;
}

const StoreContext = createContext<StoreValue | null>(null);
const SaveContext = createContext<{ saveState: SaveState } | null>(null);
const ActionsContext = createContext<Actions | null>(null);

interface BackupRecord {
  savedAt: number;
  data: AppData;
}

const TAB_ID = uid('tab_');

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, dispatch] = useReducer(reducer, undefined, emptyData);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const dataRef = useRef(data);
  dataRef.current = data;
  const skipPersist = useRef(true); // skip the initial empty state + hydrations
  const channel = useRef<BroadcastChannel | null>(null);
  const timer = useRef<number | undefined>(undefined);

  // Load once on boot.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await kvGet<unknown>(KEYS.data);
        if (cancelled) return;
        if (stored !== undefined) {
          try {
            skipPersist.current = true;
            dispatch({ type: 'hydrate', data: validateData(stored) });
          } catch (e) {
            // Preserve the first unreadable copy; a later empty boot must not overwrite it.
            const existingBackup = await kvGet<BackupRecord>(KEYS.backup);
            if (!existingBackup?.data) {
              await kvSet(KEYS.backup, { savedAt: Date.now(), data: stored });
            }
            setLoadError(`Stored data could not be read and was moved to a backup: ${(e as Error).message}`);
          }
        } else {
          // No stored data — verify IndexedDB is actually available (WebView2 may fail silently)
          const status = idbStatus();
          if (status.backend === 'localstorage') {
            console.warn('[ORBIT] IndexedDB unavailable, falling back to localStorage:', status.failureReason);
          }
        }
      } catch (e) {
        setLoadError(`Local storage is unavailable: ${(e as Error).message}`);
      } finally {
        if (!cancelled) setReady(true);
        void requestPersistence();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setSaveState('saving');
    try {
      await kvSet(KEYS.data, dataRef.current);
      // Read-after-write verification for WebView2 IndexedDB persistence
      const writtenBack = await kvGet<unknown>(KEYS.data);
      if (writtenBack === undefined) {
        throw new Error('IndexedDB write verification failed: data not readable after write');
      }
      setSaveState('saved');
      channel.current?.postMessage({ type: 'saved', from: TAB_ID });
    } catch (e) {
      console.error(e);
      setSaveState('error');
    }
  }, []);

  // Persist on every change (debounced). Hydrations don't trigger a write.
  useEffect(() => {
    // Never persist the empty initial state after a failed hydration.
    if (!ready || loadError) return;
    if (skipPersist.current) {
      skipPersist.current = false;
      return;
    }
    window.clearTimeout(timer.current);
    setSaveState('saving');
    timer.current = window.setTimeout(flush, 180);
  }, [data, ready, loadError, flush]);

  // Flush pending writes when the page is hidden / closed.
  useEffect(() => {
    const onHide = () => {
      if (timer.current !== undefined) void flush();
    };
    const onVis = () => document.visibilityState === 'hidden' && onHide();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
    };
  }, [flush]);

  // Cross-tab sync: when another tab saves, reload from storage.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('orbit-sync');
    channel.current = ch;
    ch.onmessage = async (e) => {
      if (e.data?.type !== 'saved' || e.data.from === TAB_ID) return;
      try {
        const stored = await kvGet<unknown>(KEYS.data);
        if (stored === undefined) return;
        skipPersist.current = true;
        dispatch({ type: 'hydrate', data: validateData(stored) });
      } catch {
        /* ignore – this tab keeps its state */
      }
    };
    return () => {
      ch.close();
      channel.current = null;
    };
  }, []);

  const actionsMemo = useMemo(() => createActions(dispatch, () => dataRef.current), []);

  // Collect initial performance snapshot when ready, then daily.
  useEffect(() => {
    // A failed load must not create a snapshot from emptyData().
    if (!ready || loadError) return;
    actionsMemo.collectPerformanceSnapshot();
    // Check daily for new day
    const checkDaily = () => {
      const today = todayKey();
      const lastSnapshot = dataRef.current.performanceHistory[dataRef.current.performanceHistory.length - 1];
      if (!lastSnapshot || lastSnapshot.date !== today) {
        actionsMemo.collectPerformanceSnapshot();
      }
    };
    const interval = setInterval(checkDaily, 60 * 60 * 1000); // check hourly
    return () => clearInterval(interval);
  }, [ready, loadError, actionsMemo]);

  const replaceAll = useCallback(
    async (next: AppData) => {
      const backup: BackupRecord = { savedAt: Date.now(), data: dataRef.current };
      // Escreve backup interno e novos dados numa única transação IndexedDB.
      // Se falhar, nenhum dos dois é alterado (atomicidade dentro da base orbit).
      await kvSetMany([
        { key: KEYS.backup, value: backup },
        { key: KEYS.data, value: next },
      ]);
      // Read-after-write verification for WebView2 IndexedDB persistence
      const writtenBack = await kvGet<unknown>(KEYS.data);
      const backupBack = await kvGet<BackupRecord>(KEYS.backup);
      if (writtenBack === undefined || backupBack === undefined) {
        throw new Error('IndexedDB write verification failed: data or backup not readable after write');
      }
      // Depois de persistir duravelmente, atualiza o estado React e notifica outras abas.
      dispatch({ type: 'data/replace', data: next, activity: act('system', 'activity.systemAction', '') });
      channel.current?.postMessage({ type: 'saved', from: TAB_ID });
      setSaveState('saved');
      setLoadError(null);
    },
    [],
  );

  const restoreBackup = useCallback(async () => {
    const rec = await kvGet<BackupRecord>(KEYS.backup);
    if (!rec) return false;
    const restored = validateData(rec.data);
    await kvSet(KEYS.backup, { savedAt: Date.now(), data: dataRef.current });
    // Read-after-write verification for WebView2 IndexedDB persistence
    const writtenBack = await kvGet<BackupRecord>(KEYS.backup);
    if (writtenBack === undefined) {
      throw new Error('IndexedDB write verification failed: backup not readable after write');
    }
    dispatch({ type: 'data/replace', data: restored, activity: act('system', 'activity.restoredBackup', '') });
    setLoadError(null);
    return true;
  }, []);

  const getBackupInfo = useCallback(async () => {
    const rec = await kvGet<BackupRecord>(KEYS.backup);
    if (!rec || typeof rec !== 'object' || !rec.data) return null;
    const d = rec.data as Partial<AppData>;
    return {
      savedAt: rec.savedAt,
      counts: {
        tasks: d.tasks?.length ?? 0,
        projects: d.projects?.length ?? 0,
        notes: d.notes?.length ?? 0,
        goals: d.goals?.length ?? 0,
        sessions: d.focusSessions?.length ?? 0,
        memories: d.memories?.length ?? 0,
      },
    };
  }, []);

  const value = useMemo<StoreValue>(
    () => ({ data, ready, loadError, actions: actionsMemo, replaceAll, restoreBackup, getBackupInfo }),
    [data, ready, loadError, actionsMemo, replaceAll, restoreBackup, getBackupInfo],
  );

  return (
    <StoreContext.Provider value={value}>
      <SaveContext.Provider value={{ saveState }}>
        <ActionsContext.Provider value={actionsMemo}>
          {children}
        </ActionsContext.Provider>
      </SaveContext.Provider>
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside <StoreProvider>');
  return ctx;
}

export function useSaveState() {
  const ctx = useContext(SaveContext);
  if (!ctx) throw new Error('useSaveState must be used inside <StoreProvider>');
  return ctx.saveState;
}

export function useActions() {
  const ctx = useContext(ActionsContext);
  if (!ctx) throw new Error('useActions must be used inside <StoreProvider>');
  return ctx;
}
