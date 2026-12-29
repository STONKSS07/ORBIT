// ─────────────────────────────────────────────────────────────
// ORBIT Advanced Assistant — Context Builder Hard Bounds
// Central immutable safety & performance limits.
// Caller inputs may never bypass these ceilings.
// ─────────────────────────────────────────────────────────────

export const ASSISTANT_CONTEXT_BOUNDS = Object.freeze({
  /** Global maximum UTF-8 serialized JSON size of the assembled context bundle (24 KiB). */
  MAX_SERIALIZED_CONTEXT_BYTES: 24 * 1024,

  /** Maximum selected records per collection. */
  MAX_TASKS: 8,
  MAX_PROJECTS: 5,
  MAX_NOTES: 4,
  MAX_GOALS: 4,
  MAX_RECURRING_TASKS: 4,
  MAX_MEMORIES: 6,
  MAX_FOCUS_SESSIONS: 5,
  MAX_ACTIVITY: 5,
  MAX_PERFORMANCE_SNAPSHOTS: 3,

  /** Bounded relationship expansion fan-out (still capped by collection maxima above). */
  MAX_TASKS_PER_PROJECT: 3,
  MAX_FOCUS_SESSIONS_PER_TASK: 2,

  /** Character clipping limits per field. */
  MAX_NOTE_EXCERPT_CHARS: 600,
  MAX_EXCERPT_CHARS: 400,
  MAX_TITLE_CHARS: 160,
  MAX_ID_CHARS: 120,
  MAX_TAG_CHARS: 40,
  MAX_TAGS_PER_ITEM: 10,

  /** Query and explicit selection intake limits. */
  MAX_QUERY_CHARS: 2048,
  MAX_RAW_QUERY_TOKENS_SCANNED: 128,
  MAX_QUERY_TOKENS: 24,
  MAX_QUERY_TOKEN_CHARS: 64,
  MAX_EXPLICIT_SELECTIONS: 16,

  /** Recurrence scan ceilings (strictly O(1) bounded day iteration; zero history array allocation). */
  MAX_RECURRENCE_HORIZON_DAYS: 366,
  MAX_RECURRENCE_LOOKBACK_DAYS: 366,
} as const);

export type AssistantContextBounds = typeof ASSISTANT_CONTEXT_BOUNDS;
