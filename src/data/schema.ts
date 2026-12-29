// Validation for persisted data and imported files.
// Hand-written (no dependency) so error messages can point at the exact field.

import { isValidKey } from '../lib/date';
import { ALL_LANG_CODES } from '../lib/i18n/types';
import {
  ACCENTS,
  DEFAULT_SETTINGS,
  FOCUS_MODES,
  GLASS_MODES,
  GRAPHICS_QUALITIES,
  MEMORY_ENTITY_KINDS,
  MEMORY_SOURCE_KINDS,
  MEMORY_STATUSES,
  OCCURRENCE_STATUSES,
  PRIORITIES,
  PROJECT_STATUSES,
  RECURRENCE_FREQS,
  RECURRENCE_STATUSES,
  SCHEMA_VERSION,
  TASK_STATUSES,
  type AppData,
  type ExportFile,
  type GoalGlobalSnapshot,
  type Memory,
  type MemoryTombstone,
  type OccurrenceStatus,
  type Settings,
} from './types';
import {
  MAX_MEMORIES,
  MAX_MEMORY_CONTENT_LENGTH,
  MAX_MEMORY_ID_LENGTH,
  MAX_MEMORY_ORIGIN_LENGTH,
  MAX_MEMORY_TAGS,
  MAX_MEMORY_TAG_LENGTH,
  MAX_MEMORY_TITLE_LENGTH,
  boundTombstones,
  containsForbiddenSecret,
  isValidMemoryCategory,
} from '../memory/validation';

export class ValidationError extends Error {
  constructor(public issues: string[]) {
    super(issues[0] ?? 'Invalid data');
    this.name = 'ValidationError';
  }
}

type Obj = Record<string, unknown>;
const GOAL_SNAPSHOT_REASONS = ['created', 'updated', 'progress', 'deleted'] as const;
const MAX_GOAL_GLOBAL_HISTORY = 500;
const RETIRED_LANGUAGE_CODES = new Set(['es', 'fr', 'ar', 'zh-CN', 'hi', 'bn', 'ru', 'ur', 'id', 'de', 'ja', 'sw', 'tr', 'ko', 'it', 'vi']);
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

class Checker {
  issues: string[] = [];
  fail(path: string, msg: string) {
    if (this.issues.length < 12) this.issues.push(`${path} ${msg}`);
  }
  str(o: Obj, k: string, path: string, { required = true, max = 20000 } = {}) {
    const v = o[k];
    if (typeof v !== 'string') return this.fail(`${path}.${k}`, 'must be text');
    if (required && !v.trim()) this.fail(`${path}.${k}`, 'must not be empty');
    if (v.length > max) this.fail(`${path}.${k}`, `is longer than ${max} characters`);
  }
  num(o: Obj, k: string, path: string, { nullable = false, min = -Infinity, max = Infinity } = {}) {
    const v = o[k];
    if (nullable && v === null) return;
    if (typeof v !== 'number' || !Number.isFinite(v)) return this.fail(`${path}.${k}`, 'must be a number');
    if (v < min) this.fail(`${path}.${k}`, `must be ≥ ${min}`);
    if (v > max) this.fail(`${path}.${k}`, `must be ≤ ${max}`);
  }
  bool(o: Obj, k: string, path: string) {
    if (typeof o[k] !== 'boolean') this.fail(`${path}.${k}`, 'must be true or false');
  }
  oneOf(o: Obj, k: string, path: string, options: readonly string[]) {
    if (!options.includes(o[k] as string)) this.fail(`${path}.${k}`, `must be one of: ${options.join(', ')}`);
  }
  dateKey(o: Obj, k: string, path: string) {
    const v = o[k];
    if (v === null) return;
    if (!isValidKey(v)) this.fail(`${path}.${k}`, 'must be a date (YYYY-MM-DD) or null');
  }
  nullableStr(o: Obj, k: string, path: string) {
    const v = o[k];
    if (v !== null && typeof v !== 'string') this.fail(`${path}.${k}`, 'must be text or null');
  }
}

function checkArray(
  c: Checker,
  data: Obj,
  key: string,
  each: (item: Obj, path: string) => void,
  { requireId = true }: { requireId?: boolean } = {},
) {
  const arr = data[key];
  if (!Array.isArray(arr)) return c.fail(key, 'must be a list');
  const ids = new Set<string>();
  arr.forEach((item, i) => {
    const path = `${key}[${i}]`;
    if (!isObj(item)) return c.fail(path, 'must be an object');
    if (requireId) {
      if (typeof item.id !== 'string' || !item.id) c.fail(`${path}.id`, 'must be a non-empty string');
      else if (ids.has(item.id)) c.fail(`${path}.id`, `is duplicated ("${item.id}")`);
      else ids.add(item.id);
    }
    each(item, path);
  });
}

/** Fill in fields that may be missing from older-but-compatible payloads. */
function normalizeSettings(raw: unknown): Settings {
  const s = isObj(raw) ? raw : {};
  const next = { ...DEFAULT_SETTINGS, ...(s as Partial<Settings>) };
  if (!['essential', 'intelligent', 'advanced'].includes(next.profile)) next.profile = 'essential';
  if (typeof next.graphics3dEnabled !== 'boolean') next.graphics3dEnabled = DEFAULT_SETTINGS.graphics3dEnabled;
  if (typeof next.graphics3dAutoRotate !== 'boolean') next.graphics3dAutoRotate = DEFAULT_SETTINGS.graphics3dAutoRotate;
  if (!GRAPHICS_QUALITIES.includes(next.graphics3dQuality)) next.graphics3dQuality = DEFAULT_SETTINGS.graphics3dQuality;
  if (typeof next.graphics3dSuspendOffscreen !== 'boolean') next.graphics3dSuspendOffscreen = DEFAULT_SETTINGS.graphics3dSuspendOffscreen;
  if (typeof next.graphics3dAdaptiveLimits !== 'boolean') next.graphics3dAdaptiveLimits = DEFAULT_SETTINGS.graphics3dAdaptiveLimits;
  if (!GLASS_MODES.includes(next.glassMode)) next.glassMode = DEFAULT_SETTINGS.glassMode;
  if (typeof next.memoryEnabled !== 'boolean') next.memoryEnabled = DEFAULT_SETTINGS.memoryEnabled;
  return next;
}

export function validateData(input: unknown): AppData {
  if (!isObj(input)) throw new ValidationError(['data must be an object']);
  const c = new Checker();
  const data: Obj = { ...input, settings: normalizeSettings(input.settings) };
  for (const k of ['tasks', 'projects', 'notes', 'goals', 'focusSessions', 'activity', 'recurringTasks', 'performanceHistory', 'goalGlobalHistory', 'memories', 'memoryTombstones']) {
    if (data[k] === undefined) data[k] = [];
  }

  checkArray(c, data, 'projects', (p, path) => {
    c.str(p, 'name', path, { max: 200 });
    c.str(p, 'description', path, { required: false });
    c.oneOf(p, 'status', path, PROJECT_STATUSES);
    c.oneOf(p, 'priority', path, PRIORITIES);
    c.dateKey(p, 'startDate', path);
    c.dateKey(p, 'deadline', path);
    c.bool(p, 'archived', path);
    c.num(p, 'createdAt', path);
    c.num(p, 'updatedAt', path);
    if (p.modelAssetId !== undefined && p.modelAssetId !== null && typeof p.modelAssetId !== 'string')
      c.fail(`${path}.modelAssetId`, 'must be text or null');
    if (p.modelBrightness !== undefined && p.modelBrightness !== null) {
      if (typeof p.modelBrightness !== 'number' || !Number.isFinite(p.modelBrightness))
        c.fail(`${path}.modelBrightness`, 'must be a number');
      else if (p.modelBrightness < 50 || p.modelBrightness > 200)
        c.fail(`${path}.modelBrightness`, 'must be between 50 and 200');
    } else {
      p.modelBrightness = 100;
    }
  });
  const projectIds = new Set(((data.projects as Obj[]) ?? []).map((p) => p?.id));

  checkArray(c, data, 'tasks', (t, path) => {
    c.str(t, 'title', path, { max: 300 });
    c.str(t, 'description', path, { required: false });
    c.oneOf(t, 'priority', path, PRIORITIES);
    c.oneOf(t, 'status', path, TASK_STATUSES);
    c.dateKey(t, 'dueDate', path);
    c.nullableStr(t, 'projectId', path);
    if (typeof t.projectId === 'string' && !projectIds.has(t.projectId))
      c.fail(`${path}.projectId`, `references a project that does not exist ("${t.projectId}")`);
    c.num(t, 'createdAt', path);
    c.num(t, 'updatedAt', path);
    c.num(t, 'completedAt', path, { nullable: true });
  });

  checkArray(c, data, 'notes', (n, path) => {
    c.str(n, 'title', path, { required: false, max: 300 });
    c.str(n, 'content', path, { required: false, max: 500_000 });
    if (!Array.isArray(n.tags) || n.tags.some((t) => typeof t !== 'string')) c.fail(`${path}.tags`, 'must be a list of text');
    c.bool(n, 'pinned', path);
    c.num(n, 'createdAt', path);
    c.num(n, 'updatedAt', path);
  });

  checkArray(c, data, 'goals', (g, path) => {
    c.str(g, 'title', path, { max: 200 });
    c.str(g, 'description', path, { required: false });
    c.dateKey(g, 'targetDate', path);
    c.num(g, 'target', path, { min: 0.0001 });
    c.num(g, 'current', path, { min: 0 });
    c.str(g, 'unit', path, { required: false, max: 40 });
    c.num(g, 'createdAt', path);
    c.num(g, 'updatedAt', path);
    c.num(g, 'completedAt', path, { nullable: true });
    if (!Array.isArray(g.log)) c.fail(`${path}.log`, 'must be a list');
    else
      g.log.forEach((e, i) => {
        if (!isObj(e) || typeof e.at !== 'number' || typeof e.value !== 'number') {
          c.fail(`${path}.log[${i}]`, 'must have numeric "at" and "value"');
        } else if (e.target !== undefined && (typeof e.target !== 'number' || !Number.isFinite(e.target) || e.target <= 0)) {
          c.fail(`${path}.log[${i}].target`, 'must be a positive number');
        }
      });
  });

  checkArray(c, data, 'focusSessions', (s, path) => {
    c.oneOf(s, 'mode', path, FOCUS_MODES);
    c.num(s, 'durationMs', path, { min: 0 });
    c.num(s, 'startedAt', path);
    c.num(s, 'completedAt', path);
    if (s.taskId === undefined) s.taskId = null;
    c.nullableStr(s, 'taskId', path);
  });

  checkArray(c, data, 'activity', (a, path) => {
    c.str(a, 'verb', path, { max: 80 });
    c.str(a, 'label', path, { required: false, max: 400 });
    c.num(a, 'at', path);
    if (a.refId === undefined) a.refId = null;
  });

  checkArray(c, data, 'recurringTasks', (rt, path) => {
    c.str(rt, 'title', path, { max: 300 });
    c.str(rt, 'description', path, { required: false });
    c.oneOf(rt, 'priority', path, PRIORITIES);
    c.nullableStr(rt, 'projectId', path);
    c.oneOf(rt, 'freq', path, RECURRENCE_FREQS);
    if (!Array.isArray(rt.weekDays) || rt.weekDays.some((d) => typeof d !== 'number' || d < 0 || d > 6))
      c.fail(`${path}.weekDays`, 'must be a list of numbers 0-6');
    if (rt.monthDay !== null && (typeof rt.monthDay !== 'number' || rt.monthDay < 1 || rt.monthDay > 31))
      c.fail(`${path}.monthDay`, 'must be 1-31 or null');
    c.dateKey(rt, 'startDate', path);
    c.dateKey(rt, 'endDate', path);
    c.oneOf(rt, 'status', path, RECURRENCE_STATUSES);
    c.num(rt, 'createdAt', path);
    c.num(rt, 'updatedAt', path);
    if (typeof rt.occurrences !== 'object' || rt.occurrences === null)
      c.fail(`${path}.occurrences`, 'must be an object');
    else {
      for (const [dateKey, status] of Object.entries(rt.occurrences)) {
        if (!isValidKey(dateKey)) c.fail(`${path}.occurrences.${dateKey}`, 'invalid date key');
        if (!OCCURRENCE_STATUSES.includes(status as OccurrenceStatus)) c.fail(`${path}.occurrences.${dateKey}`, `invalid status: ${status}`);
      }
    }
    if (typeof rt.completedAt !== 'object' || rt.completedAt === null)
      c.fail(`${path}.completedAt`, 'must be an object');
    else {
      for (const [dateKey, ts] of Object.entries(rt.completedAt)) {
        if (!isValidKey(dateKey)) c.fail(`${path}.completedAt.${dateKey}`, 'invalid date key');
        if (typeof ts !== 'number' || !Number.isFinite(ts)) c.fail(`${path}.completedAt.${dateKey}`, 'must be a number');
      }
    }
  });

  const performanceDates = new Set<string>();
  checkArray(c, data, 'performanceHistory', (snap, path) => {
    c.dateKey(snap, 'date', path);
    if (typeof snap.date === 'string') {
      if (performanceDates.has(snap.date)) c.fail(`${path}.date`, 'is duplicated');
      else performanceDates.add(snap.date);
    }
    if (snap.tasksScore !== null && snap.tasksScore !== undefined) c.num(snap, 'tasksScore', path, { nullable: true });
    if (snap.projectsScore !== null && snap.projectsScore !== undefined) c.num(snap, 'projectsScore', path, { nullable: true });
    if (snap.goalsScore !== null && snap.goalsScore !== undefined) c.num(snap, 'goalsScore', path, { nullable: true });
    if (snap.overallScore !== null && snap.overallScore !== undefined) c.num(snap, 'overallScore', path, { nullable: true });
    c.num(snap, 'tasksTotal', path, { min: 0 });
    c.num(snap, 'tasksDone', path, { min: 0 });
    c.num(snap, 'tasksInProgress', path, { min: 0 });
    c.num(snap, 'projectsEligible', path, { min: 0 });
    c.num(snap, 'projectsDone', path, { min: 0 });
    c.num(snap, 'projectsTotalTasks', path, { min: 0 });
    c.num(snap, 'projectsDoneTasks', path, { min: 0 });
    c.num(snap, 'goalsCount', path, { min: 0 });
    c.num(snap, 'goalsCompleted', path, { min: 0 });
    if (snap.goalsAvgProgress !== null && snap.goalsAvgProgress !== undefined) c.num(snap, 'goalsAvgProgress', path, { nullable: true });
    c.num(snap, 'dimensionsAvailable', path, { min: 0 });
  }, { requireId: false });

  checkArray(c, data, 'goalGlobalHistory', (snap, path) => {
    c.num(snap, 'at', path, { min: 0 });
    c.num(snap, 'avgPercent', path, { nullable: true, min: 0, max: 100 });
    c.num(snap, 'goalsCount', path, { min: 0 });
    c.num(snap, 'completedCount', path, { min: 0 });
    c.oneOf(snap, 'reason', path, GOAL_SNAPSHOT_REASONS);
    if (snap.goalId !== undefined && typeof snap.goalId !== 'string') {
      c.fail(`${path}.goalId`, 'must be text');
    }
  }, { requireId: false });

  checkArray(c, data, 'memoryTombstones', (tb, path) => {
    c.str(tb, 'id', path, { max: MAX_MEMORY_ID_LENGTH });
    c.num(tb, 'deletedAt', path, { min: 0 });
    for (const forbidden of ['title', 'content', 'tags', 'category', 'source', 'entityRef']) {
      if (tb[forbidden] !== undefined) {
        c.fail(path, 'must not retain deleted memory content');
        break;
      }
    }
  });

  if (Array.isArray(data.memories) && data.memories.length > MAX_MEMORIES) {
    c.fail('memories', `exceeds maximum limit of ${MAX_MEMORIES}`);
  }
  checkArray(c, data, 'memories', (m, path) => {
    c.str(m, 'title', path, { max: MAX_MEMORY_TITLE_LENGTH });
    c.str(m, 'content', path, { max: MAX_MEMORY_CONTENT_LENGTH });
    if (!isValidMemoryCategory(m.category)) {
      c.fail(`${path}.category`, 'must be a valid memory category');
    }
    if (!Array.isArray(m.tags) || m.tags.some((t) => typeof t !== 'string' || !t.trim() || t.trim().length > MAX_MEMORY_TAG_LENGTH)) {
      c.fail(`${path}.tags`, `must be a list of non-empty tags (max ${MAX_MEMORY_TAG_LENGTH} chars each)`);
    } else if (m.tags.length > MAX_MEMORY_TAGS) {
      c.fail(`${path}.tags`, `must have at most ${MAX_MEMORY_TAGS} tags`);
    }
    c.num(m, 'createdAt', path);
    c.num(m, 'updatedAt', path);
    if (m.lastAccessedAt === undefined) m.lastAccessedAt = null;
    c.num(m, 'lastAccessedAt', path, { nullable: true });
    if (m.reviewedAt === undefined) m.reviewedAt = null;
    c.num(m, 'reviewedAt', path, { nullable: true, min: 0 });
    c.oneOf(m, 'status', path, MEMORY_STATUSES);

    if (!isObj(m.source)) {
      c.fail(`${path}.source`, 'must be an object');
    } else {
      c.oneOf(m.source, 'kind', `${path}.source`, MEMORY_SOURCE_KINDS);
      c.str(m.source, 'origin', `${path}.source`, { max: MAX_MEMORY_ORIGIN_LENGTH });
    }

    if (m.status === 'pending_review') {
      if (isObj(m.source) && m.source.kind !== 'assistant_suggestion') {
        c.fail(`${path}.status`, 'only assistant suggestions can be pending_review');
      }
      if (m.reviewedAt !== null) {
        c.fail(`${path}.reviewedAt`, 'must be null while memory is pending_review');
      }
    }
    if (
      isObj(m.source) &&
      m.source.kind === 'assistant_suggestion' &&
      (m.status === 'active' || m.status === 'archived') &&
      (typeof m.reviewedAt !== 'number' || !Number.isFinite(m.reviewedAt) || m.reviewedAt < 0)
    ) {
      c.fail(
        `${path}.reviewedAt`,
        `must be recorded when an assistant suggestion is ${String(m.status)}`,
      );
    }

    if (m.entityRef === undefined) m.entityRef = null;
    if (m.entityRef !== null) {
      if (!isObj(m.entityRef)) {
        c.fail(`${path}.entityRef`, 'must be an object or null');
      } else {
        c.oneOf(m.entityRef, 'kind', `${path}.entityRef`, MEMORY_ENTITY_KINDS);
        c.str(m.entityRef, 'id', `${path}.entityRef`, { max: MAX_MEMORY_ID_LENGTH });
      }
    }

    const secretCandidates: string[] = [];
    if (typeof m.title === 'string') secretCandidates.push(m.title);
    if (typeof m.content === 'string') secretCandidates.push(m.content);
    if (typeof m.category === 'string') secretCandidates.push(m.category);
    if (isObj(m.source) && typeof m.source.origin === 'string') secretCandidates.push(m.source.origin);
    if (Array.isArray(m.tags)) {
      for (const t of m.tags) if (typeof t === 'string') secretCandidates.push(t);
    }
    if (secretCandidates.some((val) => containsForbiddenSecret(val))) {
      c.fail(path, 'must not contain API keys, tokens, or credentials');
    }
  });

  const s = data.settings as Obj;
  // Migrate known retired locales without rejecting data or changing user content.
  // Truly invalid values still fail validation below.
  if (typeof s.language === 'string' && RETIRED_LANGUAGE_CODES.has(s.language)) {
    s.language = DEFAULT_SETTINGS.language;
  }
  c.oneOf(s, 'theme', 'settings', ['dark', 'light']);
  c.oneOf(s, 'accent', 'settings', ACCENTS);
  c.oneOf(s, 'motion', 'settings', ['system', 'reduce', 'full']);
  c.oneOf(s, 'language', 'settings', ALL_LANG_CODES);
  c.oneOf(s, 'profile', 'settings', ['essential', 'intelligent', 'advanced']);
  c.oneOf(s, 'graphics3dQuality', 'settings', GRAPHICS_QUALITIES);
  c.oneOf(s, 'glassMode', 'settings', GLASS_MODES);
  for (const k of ['sound', 'desktopNotifications', 'autoStartBreaks', 'sidebarCollapsed', 'graphics3dEnabled', 'graphics3dAutoRotate', 'graphics3dSuspendOffscreen', 'graphics3dAdaptiveLimits', 'memoryEnabled']) c.bool(s, k, 'settings');

  if (c.issues.length) throw new ValidationError(c.issues);

  const normalizedTombstones = boundTombstones(data.memoryTombstones as MemoryTombstone[]);
  const tombstoneById = new Map(normalizedTombstones.map((tb) => [tb.id, tb.deletedAt]));
  data.memoryTombstones = normalizedTombstones;
  data.memories = (data.memories as Memory[]).filter((m) => {
    const deletedAt = tombstoneById.get(m.id);
    return deletedAt === undefined || m.updatedAt > deletedAt;
  });

  return data as unknown as AppData;
}

/** Parse + validate an exported ORBIT file. Throws ValidationError with readable issues. */
export function parseExportFile(text: string): ExportFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ValidationError(['The file is not valid JSON.']);
  }
  if (!isObj(json)) throw new ValidationError(['The file does not contain an ORBIT export object.']);
  if (json.app !== 'orbit') throw new ValidationError(['This file was not exported from ORBIT (missing "app": "orbit").']);
  const v = json.schemaVersion;
  if (typeof v !== 'number') throw new ValidationError(['The file has no schemaVersion.']);
  if (v > SCHEMA_VERSION)
    throw new ValidationError([`The file uses schema v${v}, but this version of ORBIT only understands up to v${SCHEMA_VERSION}.`]);
  const data = validateData(json.data);
  return { app: 'orbit', schemaVersion: SCHEMA_VERSION, exportedAt: String(json.exportedAt ?? ''), data };
}

export function buildExport(data: AppData): ExportFile {
  return { app: 'orbit', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), data };
}

/** Merge incoming data into current data. Items with the same id keep whichever was updated more recently. */
export function mergeData(current: AppData, incoming: AppData): AppData {
  function mergeList<T extends { id: string }>(a: T[], b: T[], stamp: (x: T) => number): T[] {
    const map = new Map(a.map((x) => [x.id, x]));
    for (const item of b) {
      const existing = map.get(item.id);
      if (!existing || stamp(item) > stamp(existing)) map.set(item.id, item);
    }
    return [...map.values()];
  }

  function mergeByDate<T extends { date: string }>(a: T[], b: T[]): T[] {
    const map = new Map(a.map((x) => [x.date, x]));
    for (const item of b) {
      const existing = map.get(item.date);
      if (!existing) map.set(item.date, item);
    }
    return [...map.values()].sort((x, y) => x.date.localeCompare(y.date));
  }

  function mergeGoalGlobalHistory(a: GoalGlobalSnapshot[], b: GoalGlobalSnapshot[]): GoalGlobalSnapshot[] {
    const map = new Map<string, GoalGlobalSnapshot>();
    for (const snap of [...a, ...b]) {
      const key = `${snap.at}:${snap.reason}:${snap.goalId ?? ''}`;
      if (!map.has(key)) map.set(key, snap);
    }
    return [...map.values()].sort((x, y) => x.at - y.at).slice(-MAX_GOAL_GLOBAL_HISTORY);
  }

  const upd = (x: { updatedAt: number }) => x.updatedAt;
  const mergedTombstones = boundTombstones([
    ...(current.memoryTombstones ?? []),
    ...(incoming.memoryTombstones ?? []),
  ]);
  const tombstoneMap = new Map(mergedTombstones.map((tb) => [tb.id, tb.deletedAt]));
  const mergedMemories = mergeList(current.memories ?? [], incoming.memories ?? [], upd)
    .filter((m) => {
      const deletedAt = tombstoneMap.get(m.id);
      return deletedAt === undefined || m.updatedAt > deletedAt;
    })
    .slice(0, MAX_MEMORIES);

  return {
    tasks: mergeList(current.tasks, incoming.tasks, upd),
    projects: mergeList(current.projects, incoming.projects, upd),
    notes: mergeList(current.notes, incoming.notes, upd),
    goals: mergeList(current.goals, incoming.goals, upd),
    focusSessions: mergeList(current.focusSessions, incoming.focusSessions, (s) => s.completedAt),
    activity: mergeList(current.activity, incoming.activity, (a) => a.at)
      .sort((a, b) => b.at - a.at)
      .slice(0, 300),
    recurringTasks: mergeList(current.recurringTasks, incoming.recurringTasks, upd),
    performanceHistory: mergeByDate(current.performanceHistory ?? [], incoming.performanceHistory ?? []).slice(-365),
    goalGlobalHistory: mergeGoalGlobalHistory(current.goalGlobalHistory ?? [], incoming.goalGlobalHistory ?? []),
    memories: mergedMemories,
    memoryTombstones: mergedTombstones,
    settings: current.settings,
  };
}
