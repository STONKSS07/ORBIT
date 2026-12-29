// ─────────────────────────────────────────────────────────────
// ORBIT data model — single source of truth for every section.
// ─────────────────────────────────────────────────────────────

import type { LangCode } from '../lib/i18n/types';

export const SCHEMA_VERSION = 1;

export type Priority = 'low' | 'medium' | 'high';
export const PRIORITIES: Priority[] = ['low', 'medium', 'high'];

export type TaskStatus = 'todo' | 'in_progress' | 'done';
export const TASK_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'done'];

/** Calendar dates are stored as local `YYYY-MM-DD` strings. Instants are epoch ms. */
export type DateKey = string;

export interface Task {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  status: TaskStatus;
  dueDate: DateKey | null;
  projectId: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  /** If set, this task is an occurrence of a recurring series. */
  recurrenceId?: string;
  /** The specific date this occurrence was scheduled for (may differ from dueDate if user changed it). */
  occurrenceDate?: DateKey;
}

/** Recurrence frequency types. */
export type RecurrenceFreq = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom';
export const RECURRENCE_FREQS: RecurrenceFreq[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'custom'];

/** Days of week (0 = Sunday, 1 = Monday, ...). Used for custom weekly patterns. */
export type WeekDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Status of a recurring series. */
export type RecurrenceStatus = 'active' | 'paused' | 'archived';
export const RECURRENCE_STATUSES: RecurrenceStatus[] = ['active', 'paused', 'archived'];

/** Status of an individual occurrence. */
export type OccurrenceStatus = 'pending' | 'completed' | 'failed';
export const OCCURRENCE_STATUSES: OccurrenceStatus[] = ['pending', 'completed', 'failed'];

/** Recurring task series definition. */
export interface RecurringTask {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  projectId: string | null;
  freq: RecurrenceFreq;
  /** For 'weekly'/'custom': which weekdays the task occurs (Monday=1...Sunday=0). */
  weekDays: WeekDay[];
  /** For 'monthly': day of month (1-31). */
  monthDay: number | null;
  startDate: DateKey;
  endDate: DateKey | null;
  status: RecurrenceStatus;
  createdAt: number;
  updatedAt: number;
  /** History of occurrences: date -> status */
  occurrences: Record<DateKey, OccurrenceStatus>;
  /** Timestamps of completion for occurrences (date -> epoch ms). */
  completedAt: Record<DateKey, number>;
}

/** Default empty occurrences object. */
export const emptyOccurrences = (): Record<DateKey, OccurrenceStatus> => ({});

export type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed';
export const PROJECT_STATUSES: ProjectStatus[] = ['planning', 'active', 'on_hold', 'completed'];

export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  priority: Priority;
  startDate: DateKey | null;
  deadline: DateKey | null;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  /** Referência opcional a um ativo 3D (GLB) armazenado no banco orbit-assets. */
  modelAssetId?: string | null;
  /** Brilho individual do modelo 3D associado ao projeto, em percentagem.
   * 100 = iluminação neutra de referência. Mínimo 50, máximo 200. */
  modelBrightness?: number;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface GoalLogEntry {
  at: number;
  value: number;
  /** Target value at the time this observation was recorded (optional for legacy entries). */
  target?: number;
}

export interface Goal {
  id: string;
  title: string;
  description: string;
  targetDate: DateKey | null;
  target: number;
  current: number;
  unit: string;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  log: GoalLogEntry[];
}

export type FocusMode = 'focus' | 'short' | 'long';
export const FOCUS_MODES: FocusMode[] = ['focus', 'short', 'long'];

export interface FocusSession {
  id: string;
  mode: FocusMode;
  durationMs: number;
  startedAt: number;
  completedAt: number;
  taskId: string | null;
}

export type ActivityKind = 'task' | 'project' | 'note' | 'goal' | 'focus' | 'system';

export interface Activity {
  id: string;
  kind: ActivityKind;
  verb: string;
  label: string;
  at: number;
  refId: string | null;
}

export type AccentKey = 'electric' | 'mint' | 'ion' | 'solar' | 'plasma';
export const ACCENTS: AccentKey[] = ['electric', 'mint', 'ion', 'solar', 'plasma'];

export type GraphicsQuality = 'auto' | 'economy' | 'balanced';
export const GRAPHICS_QUALITIES: GraphicsQuality[] = ['auto', 'economy', 'balanced'];

export type GlassMode = 'off' | 'balanced' | 'immersive' | 'glass';
export const GLASS_MODES: GlassMode[] = ['off', 'balanced', 'immersive', 'glass'];
export const DESKTOP_GLASS_MODES: GlassMode[] = ['off', 'balanced', 'immersive', 'glass'];

export const BUILT_IN_MEMORY_CATEGORIES = [
  'preferences',
  'working_style',
  'long_term_goals',
  'personal_context',
  'projects_commitments',
  'technical_preferences',
  'general_knowledge',
] as const;

export type BuiltInMemoryCategory = (typeof BUILT_IN_MEMORY_CATEGORIES)[number];

/** Extensible category identifier: one of the built-in categories or a validated custom slug. */
export type MemoryCategory = BuiltInMemoryCategory | (string & {});

export const MEMORY_STATUSES = ['pending_review', 'active', 'archived'] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export const MEMORY_SOURCE_KINDS = ['user_manual', 'assistant_suggestion'] as const;
export type MemorySourceKind = (typeof MEMORY_SOURCE_KINDS)[number];

export interface MemorySource {
  kind: MemorySourceKind;
  /** Non-sensitive provenance descriptor (e.g. 'settings', 'assistant', 'review'). */
  origin: string;
}

export const MEMORY_ENTITY_KINDS = ['task', 'project', 'note', 'goal', 'recurring_task'] as const;
export type MemoryEntityKind = (typeof MEMORY_ENTITY_KINDS)[number];

export interface MemoryEntityRef {
  kind: MemoryEntityKind;
  id: string;
}

export interface Memory {
  id: string;
  title: string;
  content: string;
  category: MemoryCategory;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  lastAccessedAt: number | null;
  source: MemorySource;
  entityRef: MemoryEntityRef | null;
  status: MemoryStatus;
  reviewedAt: number | null;
}

/**
 * Minimal deletion tombstone used for anti-resurrection during import/merge.
 * Intentionally stores ONLY the deleted memory ID and deletion timestamp —
 * never retains original title, content, tags, category, or provenance.
 */
export interface MemoryTombstone {
  id: string;
  deletedAt: number;
}

export interface Settings {
  theme: 'dark' | 'light';
  accent: AccentKey;
  motion: 'system' | 'reduce' | 'full';
  sound: boolean;
  desktopNotifications: boolean;
  autoStartBreaks: boolean;
  sidebarCollapsed: boolean;
  language: LangCode;
  profile: 'essential' | 'intelligent' | 'advanced';
  /** Renderização WebGL dos modelos 3D ativada globalmente. */
  graphics3dEnabled: boolean;
  /** Rotação horizontal automática do modelo (eixo Y). */
  graphics3dAutoRotate: boolean;
  /** Predefinição de qualidade: economia, equilibrada ou automática. */
  graphics3dQuality: GraphicsQuality;
  /** Suspender renderização quando o modelo está fora da área visível. */
  graphics3dSuspendOffscreen: boolean;
  /** Reduzir a carga de renderização quando o desempenho está abaixo do alvo. */
  graphics3dAdaptiveLimits: boolean;
  /** Intensidade dos efeitos visuais Liquid Glass. */
  glassMode: GlassMode;
  /** Ativa ou pausa a utilização do sistema de Memória Persistente (perfil Advanced). */
  memoryEnabled: boolean;
}

export interface PerformanceSnapshot {
  date: DateKey;
  tasksScore: number | null;
  projectsScore: number | null;
  goalsScore: number | null;
  overallScore: number | null;
  tasksTotal: number;
  tasksDone: number;
  tasksInProgress: number;
  projectsEligible: number;
  projectsDone: number;
  projectsTotalTasks: number;
  projectsDoneTasks: number;
  goalsCount: number;
  goalsCompleted: number;
  goalsAvgProgress: number | null;
  dimensionsAvailable: number;
}

export type GoalGlobalSnapshotReason = 'created' | 'updated' | 'progress' | 'deleted';

export interface GoalGlobalSnapshot {
  /** Exact epoch ms when the global goal state changed. */
  at: number;
  /** Arithmetic mean of capped 0..100% progress across all goals at `at`, or null if 0 goals remain. */
  avgPercent: number | null;
  /** Total number of goals present in the workspace at `at`. */
  goalsCount: number;
  /** Number of completed goals (current >= target) at `at`. */
  completedCount: number;
  /** Mutation that produced this snapshot. */
  reason: GoalGlobalSnapshotReason;
  /** Optional goal id that triggered the snapshot. */
  goalId?: string;
}

export interface AppData {
  tasks: Task[];
  projects: Project[];
  notes: Note[];
  goals: Goal[];
  focusSessions: FocusSession[];
  activity: Activity[];
  settings: Settings;
  recurringTasks: RecurringTask[];
  performanceHistory: PerformanceSnapshot[];
  goalGlobalHistory: GoalGlobalSnapshot[];
  memories: Memory[];
  memoryTombstones: MemoryTombstone[];
}

export interface ExportFile {
  app: 'orbit';
  schemaVersion: number;
  exportedAt: string;
  data: AppData;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accent: 'electric',
  motion: 'system',
  sound: true,
  desktopNotifications: false,
  autoStartBreaks: false,
  sidebarCollapsed: false,
  language: 'pt-MZ',
  profile: 'essential',
  graphics3dEnabled: true,
  graphics3dAutoRotate: true,
  graphics3dQuality: 'auto',
  graphics3dSuspendOffscreen: true,
  graphics3dAdaptiveLimits: true,
  glassMode: 'immersive',
  memoryEnabled: true,
};

export function emptyData(): AppData {
  return {
    tasks: [],
    projects: [],
    notes: [],
    goals: [],
    focusSessions: [],
    activity: [],
    settings: { ...DEFAULT_SETTINGS },
    recurringTasks: [],
    performanceHistory: [],
    goalGlobalHistory: [],
    memories: [],
    memoryTombstones: [],
  };
}

export const FOCUS_DURATIONS: Record<FocusMode, number> = {
  focus: 25 * 60_000,
  short: 5 * 60_000,
  long: 15 * 60_000,
};
