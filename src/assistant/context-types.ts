// ─────────────────────────────────────────────────────────────
// ORBIT Advanced Assistant — Context Builder Contracts
// Pure read-only, deterministic context assembly contracts.
// Distinct from src/intelligence/context.ts analytics context.
// ─────────────────────────────────────────────────────────────

import type {
  ActivityKind,
  DateKey,
  FocusMode,
  MemoryCategory,
  MemoryEntityRef,
  MemorySourceKind,
  PerformanceSnapshot,
  Priority,
  ProjectStatus,
  RecurrenceFreq,
  RecurrenceStatus,
  TaskStatus,
  WeekDay,
} from '../data/types';
import type { GoalStatus, ProjectProgress } from '../data/selectors';

export const ASSISTANT_ENTITY_KINDS = [
  'task',
  'project',
  'note',
  'goal',
  'recurring_task',
  'memory',
  'focus_session',
] as const;

export type AssistantEntityKind = (typeof ASSISTANT_ENTITY_KINDS)[number];

export interface AssistantEntityRef {
  kind: AssistantEntityKind;
  id: string;
}

export type AssistantSourceCollection =
  | 'tasks'
  | 'projects'
  | 'notes'
  | 'goals'
  | 'recurringTasks'
  | 'memories'
  | 'focusSessions'
  | 'activity'
  | 'performanceHistory';

export type AssistantSelectionReason =
  | 'explicit'
  | 'query_match'
  | 'relationship'
  | 'intent_slice';

export interface AssistantRecordProvenance {
  sourceCollection: AssistantSourceCollection;
  sourceId: string;
  selectionReason: AssistantSelectionReason;
  score: number;
  updatedAt: number | null;
}

export interface AssistantMemoryRecordProvenance extends AssistantRecordProvenance {
  sourceCollection: 'memories';
  memorySource: {
    kind: MemorySourceKind;
    origin: string;
    isExplicitUserStatement: boolean;
    reviewedAt: number | null;
  };
}

export interface AssistantTaskContextItem {
  id: string;
  title: string;
  descriptionExcerpt: string | null;
  priority: Priority;
  status: TaskStatus;
  dueDate: DateKey | null;
  isOverdue: boolean;
  /** Resolved only when the referenced project exists in current AppData; otherwise null. */
  projectId: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  recurrenceId: string | null;
  occurrenceDate: DateKey | null;
  provenance: AssistantRecordProvenance;
  truncatedFields: string[];
  omittedSensitiveFields: string[];
}

export interface AssistantProjectContextItem {
  id: string;
  name: string;
  descriptionExcerpt: string | null;
  status: ProjectStatus;
  priority: Priority;
  startDate: DateKey | null;
  deadline: DateKey | null;
  archived: boolean;
  progress: ProjectProgress;
  createdAt: number;
  updatedAt: number;
  provenance: AssistantRecordProvenance;
  truncatedFields: string[];
  omittedSensitiveFields: string[];
}

export interface AssistantNoteContextItem {
  id: string;
  title: string;
  contentExcerpt: string | null;
  tags: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  provenance: AssistantRecordProvenance;
  truncatedFields: string[];
  omittedSensitiveFields: string[];
}

export interface AssistantGoalContextItem {
  id: string;
  title: string;
  descriptionExcerpt: string | null;
  targetDate: DateKey | null;
  target: number;
  current: number;
  unit: string | null;
  percent: number;
  goalStatus: GoalStatus;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  provenance: AssistantRecordProvenance;
  truncatedFields: string[];
  omittedSensitiveFields: string[];
}

export interface AssistantRecurringTaskContextItem {
  id: string;
  title: string;
  descriptionExcerpt: string | null;
  priority: Priority;
  /** Resolved only when the referenced project exists in current AppData; otherwise null. */
  projectId: string | null;
  freq: RecurrenceFreq;
  weekDays: WeekDay[];
  monthDay: number | null;
  startDate: DateKey;
  endDate: DateKey | null;
  status: RecurrenceStatus;
  nextOccurrence: DateKey | null;
  /** Exact streak count when established within the lookback window; null if truncated by lookback cap. */
  currentStreak: number | null;
  createdAt: number;
  updatedAt: number;
  provenance: AssistantRecordProvenance;
  truncatedFields: string[];
  omittedSensitiveFields: string[];
}

export interface AssistantMemoryContextItem {
  id: string;
  title: string;
  contentExcerpt: string;
  category: MemoryCategory;
  tags: string[];
  /** Resolved only when the referenced entity of exact kind exists in current AppData; otherwise null. */
  entityRef: MemoryEntityRef | null;
  updatedAt: number;
  provenance: AssistantMemoryRecordProvenance;
  truncatedFields: string[];
  omittedSensitiveFields: string[];
}

export interface AssistantFocusSessionContextItem {
  id: string;
  mode: FocusMode;
  durationMs: number;
  startedAt: number;
  completedAt: number;
  /** Resolved only when the referenced task exists in current AppData; otherwise null. */
  taskId: string | null;
  provenance: AssistantRecordProvenance;
  omittedSensitiveFields: string[];
}

export interface AssistantActivityContextItem {
  id: string;
  kind: ActivityKind;
  verb: string;
  labelExcerpt: string;
  at: number;
  refId: string | null;
  /** Explicit existence check; Activity refId is never assumed to prove current entity existence. */
  referencedEntityExists: boolean;
  provenance: AssistantRecordProvenance;
  truncatedFields: string[];
  omittedSensitiveFields: string[];
}

export interface AssistantPerformanceSnapshotItem extends PerformanceSnapshot {
  provenance: AssistantRecordProvenance;
}

export type AssistantRelationshipType =
  | 'task_belongs_to_project'
  | 'project_has_task'
  | 'recurring_task_belongs_to_project'
  | 'focus_session_for_task'
  | 'memory_references_entity';

export interface AssistantRelationshipEdge {
  from: AssistantEntityRef;
  to: AssistantEntityRef;
  relation: AssistantRelationshipType;
}

export interface AssistantTruncationSummary {
  fieldTruncatedCount: number;
  collectionCapDroppedCount: number;
  byteBudgetDroppedCount: number;
  byteBudgetExceeded: boolean;
  sensitiveRecordsOmittedCount: number;
  sensitiveFieldsOmittedCount: number;
  danglingReferencesIgnoredCount: number;
  queryTokensTruncated: boolean;
  explicitSelectionsTruncated: boolean;
  anyTruncatedOrOmitted: boolean;
}

export interface AssistantContextTrustPolicy {
  readonly userContentTrust: 'untrusted_data_only';
  readonly containsSystemInstructions: false;
  readonly profileCheckIsLocalEligibilityOnly: true;
}

export interface AssistantContextQueryInfo {
  normalizedTokens: string[];
  tokenCount: number;
  includesPerformanceIntent: boolean;
  includesRecentActivityIntent: boolean;
  includesFocusIntent: boolean;
}

/**
 * Input contract for assistant context assembly.
 * Intentionally excludes caller-controlled limits so safety bounds cannot be bypassed.
 */
export interface AssistantContextRequest {
  query: string;
  selectedEntities?: readonly AssistantEntityRef[];
  /** Injectable epoch ms clock for deterministic output/tests. */
  now?: number;
  /** Injectable local calendar date (YYYY-MM-DD) for deterministic output/tests. */
  today?: DateKey;
}

export interface BoundedRecurrenceCalcResult<T> {
  value: T;
  truncated: boolean;
  daysScanned: number;
}

export interface AssistantContextBundle {
  schemaVersion: 1;
  generatedAt: number;
  today: DateKey;
  trustPolicy: AssistantContextTrustPolicy;
  query: AssistantContextQueryInfo;
  memoryIncluded: boolean;
  tasks: AssistantTaskContextItem[];
  projects: AssistantProjectContextItem[];
  notes: AssistantNoteContextItem[];
  goals: AssistantGoalContextItem[];
  recurringTasks: AssistantRecurringTaskContextItem[];
  memories: AssistantMemoryContextItem[];
  focusSessions: AssistantFocusSessionContextItem[];
  activity: AssistantActivityContextItem[];
  performanceSnapshots: AssistantPerformanceSnapshotItem[];
  relationships: AssistantRelationshipEdge[];
  truncation: AssistantTruncationSummary;
  serializedByteLengthUtf8: number;
}
