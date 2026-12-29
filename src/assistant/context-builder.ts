// ─────────────────────────────────────────────────────────────
// ORBIT Advanced Assistant — Read-Only Context Builder
//
// Selects the smallest useful, bounded, deterministic set of real
// ORBIT records for a user query, resolves valid relationships,
// and incorporates approved persistent memories strictly through
// retrieveMemoriesForContext().
//
// Local preparation layer only:
// - Never mutates AppData or updates memory access timestamps.
// - Never calls network APIs, ai_chat_complete, or providers.
// - Local profile capability checks control context eligibility
//   only and NEVER replace native Rust authorization.
// - Every output DTO uses explicit field allowlisting (zero raw
//   object spreads) and strict identifier/enum/date/secret guards.
// ─────────────────────────────────────────────────────────────

import { assertProfileCapability } from '../intelligence/capabilities';
import {
  dateMatchesRecurrence,
  goalPercent,
  goalStatus,
  isDone,
  projectProgress,
} from '../data/selectors';
import { addDays, isValidKey, toKey } from '../lib/date';
import { retrieveMemoriesForContext, type AssistantMemoryEntry } from '../memory/service';
import { containsForbiddenSecret, isValidMemoryCategory } from '../memory/validation';
import {
  FOCUS_MODES,
  MEMORY_ENTITY_KINDS,
  MEMORY_SOURCE_KINDS,
  PRIORITIES,
  PROJECT_STATUSES,
  RECURRENCE_FREQS,
  RECURRENCE_STATUSES,
  TASK_STATUSES,
  type Activity,
  type ActivityKind,
  type AppData,
  type DateKey,
  type FocusMode,
  type FocusSession,
  type Goal,
  type MemoryEntityKind,
  type MemoryEntityRef,
  type MemorySourceKind,
  type Note,
  type OccurrenceStatus,
  type PerformanceSnapshot,
  type Priority,
  type Project,
  type ProjectStatus,
  type RecurrenceFreq,
  type RecurrenceStatus,
  type RecurringTask,
  type Task,
  type TaskStatus,
  type WeekDay,
} from '../data/types';
import { ASSISTANT_CONTEXT_BOUNDS } from './context-bounds';
import {
  ASSISTANT_ENTITY_KINDS,
  type AssistantActivityContextItem,
  type AssistantContextBundle,
  type AssistantContextRequest,
  type AssistantEntityKind,
  type AssistantEntityRef,
  type AssistantFocusSessionContextItem,
  type AssistantGoalContextItem,
  type AssistantMemoryContextItem,
  type AssistantNoteContextItem,
  type AssistantPerformanceSnapshotItem,
  type AssistantProjectContextItem,
  type AssistantRecurringTaskContextItem,
  type AssistantRelationshipEdge,
  type AssistantRelationshipType,
  type AssistantSelectionReason,
  type AssistantTaskContextItem,
  type BoundedRecurrenceCalcResult,
} from './context-types';

const UTF8_ENCODER = new TextEncoder();
const ENTITY_KIND_SET = new Set<string>(ASSISTANT_ENTITY_KINDS);
const PRIORITY_SET = new Set<string>(PRIORITIES);
const TASK_STATUS_SET = new Set<string>(TASK_STATUSES);
const PROJECT_STATUS_SET = new Set<string>(PROJECT_STATUSES);
const RECURRENCE_FREQ_SET = new Set<string>(RECURRENCE_FREQS);
const RECURRENCE_STATUS_SET = new Set<string>(RECURRENCE_STATUSES);
const FOCUS_MODE_SET = new Set<string>(FOCUS_MODES);
const MEMORY_SOURCE_KIND_SET = new Set<string>(MEMORY_SOURCE_KINDS);
const MEMORY_ENTITY_KIND_SET = new Set<string>(MEMORY_ENTITY_KINDS);
const ACTIVITY_KIND_SET = new Set<ActivityKind>([
  'task',
  'project',
  'note',
  'goal',
  'focus',
  'system',
]);

const PERFORMANCE_SNAPSHOT_ALLOWLIST = new Set<string>([
  'date',
  'tasksScore',
  'projectsScore',
  'goalsScore',
  'overallScore',
  'tasksTotal',
  'tasksDone',
  'tasksInProgress',
  'projectsEligible',
  'projectsDone',
  'projectsTotalTasks',
  'projectsDoneTasks',
  'goalsCount',
  'goalsCompleted',
  'goalsAvgProgress',
  'dimensionsAvailable',
]);

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const QUERY_TOKEN_REGEX = /[\p{L}\p{N}_-]+/gu;

/** Additional conservative credential-like patterns beyond memory validation's built-in set. */
const EXTRA_CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /(?:^|[^A-Za-z0-9])(?:AIza[0-9A-Za-z_-]{20,}|nvapi-[0-9A-Za-z_-]{16,}|sk-(?:ant-|proj-|live-|test-)?[0-9A-Za-z_-]{16,}|(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|AKIA[0-9A-Z]{16})/,
  /\bBasic\s+[A-Za-z0-9+/=]{16,}\b/i,
  /\bx-api-key\s*[:=]\s*\S{10,}/i,
  /\b(?:password|passwd|auth[_-]?token|refresh[_-]?token|session[_-]?token|bearer[_-]?token)\s*[:=]\s*['"]?\S{8,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
];

/** Conversational filler & greetings that must never trigger a dump of private records. */
const STOPWORDS = new Set<string>([
  'the', 'and', 'for', 'with', 'what', 'how', 'can', 'you', 'me', 'my', 'please', 'help',
  'to', 'do', 'be', 'is', 'it', 'in', 'on', 'at', 'of', 'or', 'as', 'if', 'by', 'up', 'so', 'no', 'ok', 'yes',
  'hello', 'hi', 'hey', 'there', 'thanks', 'thank', 'this', 'that', 'these',
  'those', 'have', 'has', 'had', 'are', 'was', 'were', 'been', 'will', 'would',
  'could', 'should', 'from', 'about', 'into', 'your', 'our', 'their', 'they',
  'them', 'then', 'than', 'just', 'some', 'any', 'all', 'more', 'most', 'very',
  'good', 'morning', 'afternoon', 'evening', 'night', 'anything', 'something',
  'everything', 'stuff', 'things', 'general', 'info', 'information', 'tell',
  'show', 'give', 'need', 'want', 'know', 'make', 'let', 'get', 'see',
  // Portuguese common filler/greetings
  'ola', 'olá', 'oi', 'bom', 'boa', 'dia', 'tarde', 'noite', 'tudo', 'bem',
  'sim', 'nao', 'não',
  'como', 'esta', 'está', 'estou', 'obrigado', 'obrigada', 'por', 'favor',
  'que', 'qual', 'quais', 'para', 'com', 'sem', 'uma', 'uns', 'umas', 'dos',
  'das', 'nos', 'nas', 'sobre', 'isto', 'isso', 'aquilo', 'pode', 'podes',
  'poderia', 'ajuda', 'ajudar', 'preciso', 'quero', 'fazer', 'dizer', 'ver',
  'meu', 'minha', 'meus', 'minhas', 'seu', 'sua',
]);

const PERFORMANCE_INTENT_TOKENS = new Set<string>([
  'performance', 'desempenho', 'rendimento', 'progress', 'progresso',
  'trend', 'trends', 'tendencia', 'tendência', 'tendencias', 'tendências',
  'metric', 'metrics', 'metrica', 'métrica', 'metricas', 'métricas',
  'score', 'scores', 'pontuacao', 'pontuação', 'rate', 'taxa',
  'stats', 'statistics', 'estatisticas', 'estatísticas', 'insights',
  'completion', 'conclusao', 'conclusão', 'overall', 'geral', 'mercados', 'markets',
]);

const RECENT_ACTIVITY_INTENT_TOKENS = new Set<string>([
  'activity', 'activities', 'atividade', 'atividades', 'recent', 'recente',
  'recentes', 'recently', 'recentemente', 'history', 'historico', 'histórico',
  'log', 'logs', 'registo', 'registos', 'registro', 'registros',
  'timeline', 'changelog', 'happened', 'aconteceu', 'latest', 'ultimas',
  'últimas', 'ultimos', 'últimos', 'actions', 'acoes', 'ações',
]);

const FOCUS_INTENT_TOKENS = new Set<string>([
  'focus', 'foco', 'pomodoro', 'session', 'sessions', 'sessao', 'sessão',
  'sessoes', 'sessões', 'timer', 'temporizador', 'concentracao', 'concentração',
]);

interface RankedCandidate<T> {
  item: T;
  id: string;
  tier: 1 | 2 | 3; // 3 = explicit, 2 = query_match/intent_slice, 1 = relationship
  reason: AssistantSelectionReason;
  score: number;
  recency: number;
}

interface TokenizedQuery {
  normalizedTokens: string[];
  queryTokensTruncated: boolean;
  includesPerformanceIntent: boolean;
  includesRecentActivityIntent: boolean;
  includesFocusIntent: boolean;
}

type CounterBag = {
  fieldTruncatedCount: number;
  collectionCapDroppedCount: number;
  sensitiveRecordsOmittedCount: number;
  sensitiveFieldsOmittedCount: number;
  danglingReferencesIgnoredCount: number;
};

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function utf8ByteLength(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

export function hasSensitiveCredential(value: string | null | undefined): boolean {
  if (!value || typeof value !== 'string') return false;
  if (containsForbiddenSecret(value)) return true;
  for (const pattern of EXTRA_CREDENTIAL_PATTERNS) {
    if (pattern.test(value)) return true;
  }
  return false;
}

function isSafeIdentifier(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > ASSISTANT_CONTEXT_BOUNDS.MAX_ID_CHARS) return false;
  if (CONTROL_CHAR_REGEX.test(trimmed)) return false;
  if (hasSensitiveCredential(trimmed)) return false;
  return true;
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function safeNullableFiniteNumber(value: unknown): number | null {
  return isFiniteNum(value) ? value : null;
}

function safeNonNegativeNumber(value: unknown): number {
  return isFiniteNum(value) && value >= 0 ? value : 0;
}

function safeWeekDays(raw: unknown): WeekDay[] {
  if (!Array.isArray(raw)) return [];
  const out: WeekDay[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6 && !seen.has(item)) {
      seen.add(item);
      out.push(item as WeekDay);
    }
  }
  return out.sort((a, b) => a - b);
}

function safeMonthDay(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 31 ? raw : null;
}

function safeDateKeyField(
  raw: unknown,
  fieldName: string,
  omittedSensitiveFields: string[],
  counters: CounterBag,
): DateKey | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && hasSensitiveCredential(raw)) {
    omittedSensitiveFields.push(fieldName);
    counters.sensitiveFieldsOmittedCount += 1;
    return null;
  }
  return isValidKey(raw) ? raw : null;
}

function hasValidRecurrencePattern(rt: Pick<RecurringTask, 'freq' | 'weekDays' | 'monthDay'>): boolean {
  if (!RECURRENCE_FREQ_SET.has(rt.freq)) return false;
  switch (rt.freq) {
    case 'none':
      return false;
    case 'daily':
    case 'weekdays':
      return true;
    case 'weekly':
    case 'custom':
      return Array.isArray(rt.weekDays) && rt.weekDays.length > 0;
    case 'monthly':
      return (
        typeof rt.monthDay === 'number' &&
        Number.isInteger(rt.monthDay) &&
        rt.monthDay >= 1 &&
        rt.monthDay <= 31
      );
    default:
      return false;
  }
}

/**
 * Bounded, deterministic next-occurrence calculation for the Assistant Context Builder.
 * - Starts from max(today, rt.startDate).
 * - Never scans beyond `today + MAX_RECURRENCE_HORIZON_DAYS`.
 * - Short-circuits in 0 iterations for `none`, empty weekday schedules, invalid monthly
 *   patterns, expired end dates, or start dates beyond the configured horizon.
 * - Marks `truncated: true` when the result cannot be determined within the horizon.
 */
export function computeBoundedNextOccurrence(
  rt: RecurringTask,
  today: DateKey,
): BoundedRecurrenceCalcResult<DateKey | null> {
  if (!isValidKey(today) || !isValidKey(rt.startDate) || !hasValidRecurrencePattern(rt)) {
    return { value: null, truncated: false, daysScanned: 0 };
  }
  const endDate = rt.endDate !== null && isValidKey(rt.endDate) ? rt.endDate : null;
  if (endDate !== null && (endDate < today || endDate < rt.startDate)) {
    return { value: null, truncated: false, daysScanned: 0 };
  }

  const searchStart = rt.startDate > today ? rt.startDate : today;
  const maxDays = ASSISTANT_CONTEXT_BOUNDS.MAX_RECURRENCE_HORIZON_DAYS;
  const horizonEnd = addDays(today, maxDays);

  if (searchStart > horizonEnd) {
    return { value: null, truncated: true, daysScanned: 0 };
  }

  const scanEnd = endDate !== null && endDate < horizonEnd ? endDate : horizonEnd;
  const cappedByHorizon = endDate === null || endDate > horizonEnd;

  let daysScanned = 0;
  let cursor = searchStart;
  for (let step = 0; step <= maxDays && cursor <= scanEnd; step += 1) {
    daysScanned += 1;
    if (dateMatchesRecurrence(cursor, rt)) {
      return { value: cursor, truncated: false, daysScanned };
    }
    if (cursor === scanEnd) break;
    cursor = addDays(cursor, 1);
  }

  return {
    value: null,
    truncated: cappedByHorizon,
    daysScanned,
  };
}

/**
 * Bounded, deterministic backward streak calculation for the Assistant Context Builder.
 * - Walks backwards day-by-day without materializing scheduled occurrence history.
 * - Stops immediately as soon as the streak is broken.
 * - Strictly caps lookback to `MAX_RECURRENCE_LOOKBACK_DAYS`.
 * - If the streak never breaks within the lookback window and `rt.startDate` predates
 *   the lookback floor, returns `{ value: null, truncated: true }` instead of inventing a count.
 */
export function computeBoundedCurrentStreak(
  rt: RecurringTask,
  today: DateKey,
): BoundedRecurrenceCalcResult<number | null> {
  if (!isValidKey(today) || !isValidKey(rt.startDate) || !hasValidRecurrencePattern(rt)) {
    return { value: 0, truncated: false, daysScanned: 0 };
  }
  const endDate = rt.endDate !== null && isValidKey(rt.endDate) ? rt.endDate : null;
  if (rt.startDate > today || (endDate !== null && endDate < rt.startDate)) {
    return { value: 0, truncated: false, daysScanned: 0 };
  }

  const maxDays = ASSISTANT_CONTEXT_BOUNDS.MAX_RECURRENCE_LOOKBACK_DAYS;
  const anchorEnd = endDate !== null && endDate < today ? endDate : today;
  const lookbackFloor = addDays(anchorEnd, -maxDays);
  const effectiveFloor = rt.startDate > lookbackFloor ? rt.startDate : lookbackFloor;
  const cappedByLookback = rt.startDate < lookbackFloor;
  const occurrences = isObj(rt.occurrences) ? rt.occurrences : null;

  let streak = 0;
  let daysScanned = 0;
  let cursor = anchorEnd;

  for (let step = 0; step <= maxDays && cursor >= effectiveFloor; step += 1) {
    daysScanned += 1;
    if (dateMatchesRecurrence(cursor, rt)) {
      const rawStatus =
        occurrences && Object.prototype.hasOwnProperty.call(occurrences, cursor)
          ? occurrences[cursor]
          : undefined;
      const status: OccurrenceStatus =
        rawStatus === 'completed' || rawStatus === 'failed' || rawStatus === 'pending'
          ? rawStatus
          : 'pending';

      if (!(cursor === today && status === 'pending')) {
        if (status === 'completed') {
          streak += 1;
        } else {
          return { value: streak, truncated: false, daysScanned };
        }
      }
    }
    if (cursor === effectiveFloor) break;
    cursor = addDays(cursor, -1);
  }

  if (cappedByLookback) {
    return { value: null, truncated: true, daysScanned };
  }
  return { value: streak, truncated: false, daysScanned };
}

/**
 * Surrogate-safe slice to at most `maxChars` UTF-16 code units without splitting
 * UTF-16 surrogate pairs. Used for bounding raw query input prior to tokenization.
 */
function sliceSurrogateSafe(raw: string, maxChars: number): string {
  if (raw.length <= maxChars) return raw;
  let cut = maxChars;
  const lastCode = raw.charCodeAt(cut - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut -= 1;
  }
  return raw.slice(0, cut);
}

/**
 * Surrogate-safe clipping to at most `maxChars` UTF-16 code units without
 * splitting surrogate pairs. Never appends synthetic text beyond `maxChars`.
 */
function clipText(raw: string, maxChars: number): { text: string; truncated: boolean } {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (normalized.length <= maxChars) {
    return { text: normalized, truncated: false };
  }
  let cut = maxChars;
  const lastCode = normalized.charCodeAt(cut - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut -= 1;
  }
  const minBoundary = Math.max(1, cut - 24);
  for (let i = cut; i >= minBoundary; i--) {
    const ch = normalized.charAt(i);
    if (ch === ' ' || ch === '\n' || ch === '\t') {
      cut = i;
      break;
    }
  }
  const clipped = normalized.slice(0, cut).trimEnd();
  return { text: clipped, truncated: true };
}

/**
 * Bounded single-pass query tokenizer with O(1) intent detection memory.
 * Never retains an unbounded rawTokens array and bounds both input character
 * window (`MAX_QUERY_CHARS`) and scanned token count (`MAX_RAW_QUERY_TOKENS_SCANNED`).
 */
function tokenizeQuery(rawQuery: unknown): TokenizedQuery {
  const fullText = typeof rawQuery === 'string' ? rawQuery : '';
  let queryTokensTruncated = fullText.length > ASSISTANT_CONTEXT_BOUNDS.MAX_QUERY_CHARS;
  const boundedText = sliceSurrogateSafe(fullText, ASSISTANT_CONTEXT_BOUNDS.MAX_QUERY_CHARS).toLowerCase();

  const meaningful: string[] = [];
  const meaningfulSeen = new Set<string>();
  let includesPerformanceIntent = false;
  let includesRecentActivityIntent = false;
  let includesFocusIntent = false;
  let rawTokensScanned = 0;

  for (const match of boundedText.matchAll(QUERY_TOKEN_REGEX)) {
    if (rawTokensScanned >= ASSISTANT_CONTEXT_BOUNDS.MAX_RAW_QUERY_TOKENS_SCANNED) {
      queryTokensTruncated = true;
      break;
    }
    rawTokensScanned += 1;

    const rawToken = match[0];
    if (hasSensitiveCredential(rawToken)) continue;

    let token = rawToken;
    if (rawToken.length > ASSISTANT_CONTEXT_BOUNDS.MAX_QUERY_TOKEN_CHARS) {
      token = clipText(rawToken, ASSISTANT_CONTEXT_BOUNDS.MAX_QUERY_TOKEN_CHARS).text;
      queryTokensTruncated = true;
    }
    if (!token) continue;

    // Inline O(1) intent detection over bounded scanned tokens
    if (!includesPerformanceIntent && PERFORMANCE_INTENT_TOKENS.has(token)) {
      includesPerformanceIntent = true;
    }
    if (!includesRecentActivityIntent && RECENT_ACTIVITY_INTENT_TOKENS.has(token)) {
      includesRecentActivityIntent = true;
    }
    if (!includesFocusIntent && FOCUS_INTENT_TOKENS.has(token)) {
      includesFocusIntent = true;
    }

    const isDigitToken = /^\d+$/.test(token);
    if (!isDigitToken && token.length < 2) continue;
    if (STOPWORDS.has(token)) continue;
    if (meaningfulSeen.has(token)) continue;
    if (meaningful.length >= ASSISTANT_CONTEXT_BOUNDS.MAX_QUERY_TOKENS) {
      queryTokensTruncated = true;
      continue;
    }
    meaningfulSeen.add(token);
    meaningful.push(token);
  }

  return {
    normalizedTokens: meaningful,
    queryTokensTruncated,
    includesPerformanceIntent,
    includesRecentActivityIntent,
    includesFocusIntent,
  };
}

function sanitizeExplicitSelections(
  raw: readonly AssistantEntityRef[] | undefined,
): { refs: AssistantEntityRef[]; truncated: boolean } {
  if (!Array.isArray(raw)) return { refs: [], truncated: false };
  const refs: AssistantEntityRef[] = [];
  const seen = new Set<string>();
  let truncated = false;

  for (const entry of raw) {
    if (!isObj(entry)) continue;
    const kind = entry.kind;
    const id = entry.id;
    if (typeof kind !== 'string' || !ENTITY_KIND_SET.has(kind)) continue;
    if (!isSafeIdentifier(id)) continue;
    const cleanId = id.trim();
    const key = `${kind}:${cleanId}`;
    if (seen.has(key)) continue;
    if (refs.length >= ASSISTANT_CONTEXT_BOUNDS.MAX_EXPLICIT_SELECTIONS) {
      truncated = true;
      continue;
    }
    seen.add(key);
    refs.push({ kind: kind as AssistantEntityKind, id: cleanId });
  }

  return { refs, truncated };
}

function scoreFieldTokens(
  queryTokens: readonly string[],
  fields: {
    primary?: string;
    tags?: readonly string[];
    metadata?: readonly string[];
    body?: string;
  },
): number {
  if (queryTokens.length === 0) return 0;

  const primaryLower = fields.primary ? fields.primary.toLowerCase() : '';
  const primaryWords = primaryLower ? new Set(primaryLower.match(QUERY_TOKEN_REGEX) ?? []) : null;
  const tagsLower = fields.tags ? fields.tags.map((t) => t.toLowerCase()) : [];
  const metaLower = fields.metadata ? fields.metadata.map((m) => m.toLowerCase()) : [];
  const bodyLower = fields.body ? fields.body.toLowerCase() : '';

  let score = 0;
  let matchedDistinct = 0;

  for (const token of queryTokens) {
    let tokenScore = 0;
    if (primaryWords?.has(token)) {
      tokenScore += 10;
    } else if (primaryLower && primaryLower.includes(token)) {
      tokenScore += 5;
    }

    if (tagsLower.some((t) => t === token)) {
      tokenScore += 7;
    } else if (tagsLower.some((t) => t.includes(token))) {
      tokenScore += 4;
    }

    if (metaLower.some((m) => m === token)) {
      tokenScore += 4;
    }

    if (bodyLower && bodyLower.includes(token)) {
      tokenScore += 3;
    }

    if (tokenScore > 0) {
      matchedDistinct += 1;
      score += tokenScore;
    }
  }

  if (matchedDistinct > 1) {
    score += matchedDistinct * 2;
  }

  return score;
}

function compareRanked<T>(a: RankedCandidate<T>, b: RankedCandidate<T>): number {
  if (b.tier !== a.tier) return b.tier - a.tier;
  if (b.score !== a.score) return b.score - a.score;
  if (b.recency !== a.recency) return b.recency - a.recency;
  return compareAscii(a.id, b.id);
}

function upsertCandidate<T>(
  map: Map<string, RankedCandidate<T>>,
  candidate: RankedCandidate<T>,
): void {
  const existing = map.get(candidate.id);
  if (!existing) {
    map.set(candidate.id, candidate);
    return;
  }
  if (
    candidate.tier > existing.tier ||
    (candidate.tier === existing.tier && candidate.score > existing.score)
  ) {
    map.set(candidate.id, candidate);
  }
}

function takeTopBounded<T>(
  map: Map<string, RankedCandidate<T>>,
  maxCount: number,
): { selected: RankedCandidate<T>[]; droppedCount: number } {
  const sorted = [...map.values()].sort(compareRanked);
  if (sorted.length <= maxCount) {
    return { selected: sorted, droppedCount: 0 };
  }
  return {
    selected: sorted.slice(0, maxCount),
    droppedCount: sorted.length - maxCount,
  };
}

function sanitizeTags(
  rawTags: readonly unknown[],
  counters: CounterBag,
): { tags: string[]; truncated: boolean; omittedSensitive: boolean } {
  const safe: string[] = [];
  let truncated = false;
  let omittedSensitive = false;

  for (const tag of rawTags) {
    if (typeof tag !== 'string') continue;
    if (hasSensitiveCredential(tag)) {
      omittedSensitive = true;
      counters.sensitiveFieldsOmittedCount += 1;
      continue;
    }
    if (safe.length >= ASSISTANT_CONTEXT_BOUNDS.MAX_TAGS_PER_ITEM) {
      truncated = true;
      continue;
    }
    const clipped = clipText(tag, ASSISTANT_CONTEXT_BOUNDS.MAX_TAG_CHARS);
    if (!clipped.text) continue;
    if (clipped.truncated) truncated = true;
    safe.push(clipped.text);
  }

  if (truncated) counters.fieldTruncatedCount += 1;
  return { tags: safe, truncated, omittedSensitive };
}

function safeExcerpt(
  raw: unknown,
  maxChars: number,
  fieldName: string,
  truncatedFields: string[],
  omittedSensitiveFields: string[],
  counters: CounterBag,
): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (hasSensitiveCredential(trimmed)) {
    omittedSensitiveFields.push(fieldName);
    counters.sensitiveFieldsOmittedCount += 1;
    return null;
  }
  const clipped = clipText(trimmed, maxChars);
  if (clipped.truncated) {
    truncatedFields.push(fieldName);
    counters.fieldTruncatedCount += 1;
  }
  return clipped.text || null;
}

function safeTitle(
  raw: string,
  fieldName: string,
  truncatedFields: string[],
  counters: CounterBag,
): string {
  const clipped = clipText(raw, ASSISTANT_CONTEXT_BOUNDS.MAX_TITLE_CHARS);
  if (clipped.truncated) {
    truncatedFields.push(fieldName);
    counters.fieldTruncatedCount += 1;
  }
  return clipped.text;
}

function edgeKey(edge: AssistantRelationshipEdge): string {
  return `${edge.relation}|${edge.from.kind}:${edge.from.id}|${edge.to.kind}:${edge.to.id}`;
}

function pruneRelationshipsToSurviving(
  edges: readonly AssistantRelationshipEdge[],
  bundle: Pick<
    AssistantContextBundle,
    'tasks' | 'projects' | 'notes' | 'goals' | 'recurringTasks' | 'memories' | 'focusSessions'
  >,
): AssistantRelationshipEdge[] {
  const present = new Set<string>();
  for (const t of bundle.tasks) present.add(`task:${t.id}`);
  for (const p of bundle.projects) present.add(`project:${p.id}`);
  for (const n of bundle.notes) present.add(`note:${n.id}`);
  for (const g of bundle.goals) present.add(`goal:${g.id}`);
  for (const rt of bundle.recurringTasks) present.add(`recurring_task:${rt.id}`);
  for (const m of bundle.memories) present.add(`memory:${m.id}`);
  for (const s of bundle.focusSessions) present.add(`focus_session:${s.id}`);

  const dedup = new Map<string, AssistantRelationshipEdge>();
  for (const edge of edges) {
    const fromKey = `${edge.from.kind}:${edge.from.id}`;
    const toKey = `${edge.to.kind}:${edge.to.id}`;
    if (!present.has(fromKey) || !present.has(toKey)) continue;
    const key = edgeKey(edge);
    if (!dedup.has(key)) {
      dedup.set(key, {
        from: { kind: edge.from.kind, id: edge.from.id },
        to: { kind: edge.to.kind, id: edge.to.id },
        relation: edge.relation,
      });
    }
  }
  return [...dedup.entries()]
    .sort(([a], [b]) => compareAscii(a, b))
    .map(([, edge]) => edge);
}

type EvictableCollectionKey =
  | 'activity'
  | 'performanceSnapshots'
  | 'focusSessions'
  | 'recurringTasks'
  | 'notes'
  | 'goals'
  | 'tasks'
  | 'projects'
  | 'memories';

const EVICTION_ORDER: readonly EvictableCollectionKey[] = [
  'activity',
  'performanceSnapshots',
  'focusSessions',
  'recurringTasks',
  'notes',
  'goals',
  'tasks',
  'projects',
  'memories',
];

const EVICTION_REASON_PHASES: readonly (readonly AssistantSelectionReason[])[] = [
  ['relationship', 'intent_slice'],
  ['query_match'],
  ['explicit'],
];

function computeExactSerializedBytes(bundle: AssistantContextBundle): number {
  bundle.serializedByteLengthUtf8 = 0;
  let bytes = utf8ByteLength(JSON.stringify(bundle));
  bundle.serializedByteLengthUtf8 = bytes;
  const stabilized = utf8ByteLength(JSON.stringify(bundle));
  if (stabilized !== bytes) {
    bundle.serializedByteLengthUtf8 = stabilized;
    bytes = utf8ByteLength(JSON.stringify(bundle));
    bundle.serializedByteLengthUtf8 = bytes;
  }
  return bytes;
}

function updateAnyTruncatedFlag(bundle: AssistantContextBundle): void {
  const t = bundle.truncation;
  t.anyTruncatedOrOmitted =
    t.fieldTruncatedCount > 0 ||
    t.collectionCapDroppedCount > 0 ||
    t.byteBudgetDroppedCount > 0 ||
    t.byteBudgetExceeded ||
    t.sensitiveRecordsOmittedCount > 0 ||
    t.sensitiveFieldsOmittedCount > 0 ||
    t.danglingReferencesIgnoredCount > 0 ||
    t.queryTokensTruncated ||
    t.explicitSelectionsTruncated;
}

function enforceGlobalUtf8ByteBudget(
  bundle: AssistantContextBundle,
  allEdges: readonly AssistantRelationshipEdge[],
): void {
  updateAnyTruncatedFlag(bundle);
  let bytes = computeExactSerializedBytes(bundle);
  if (bytes <= ASSISTANT_CONTEXT_BOUNDS.MAX_SERIALIZED_CONTEXT_BYTES) {
    return;
  }

  bundle.truncation.byteBudgetExceeded = true;

  for (const phaseReasons of EVICTION_REASON_PHASES) {
    const phaseSet = new Set<AssistantSelectionReason>(phaseReasons);
    let madeProgress = true;

    while (bytes > ASSISTANT_CONTEXT_BOUNDS.MAX_SERIALIZED_CONTEXT_BYTES && madeProgress) {
      madeProgress = false;
      for (const colKey of EVICTION_ORDER) {
        if (bytes <= ASSISTANT_CONTEXT_BOUNDS.MAX_SERIALIZED_CONTEXT_BYTES) break;
        const list = bundle[colKey] as Array<{ provenance: { selectionReason: AssistantSelectionReason } }>;
        for (let idx = list.length - 1; idx >= 0; idx--) {
          if (phaseSet.has(list[idx].provenance.selectionReason)) {
            list.splice(idx, 1);
            bundle.truncation.byteBudgetDroppedCount += 1;
            bundle.relationships = pruneRelationshipsToSurviving(allEdges, bundle);
            updateAnyTruncatedFlag(bundle);
            bytes = computeExactSerializedBytes(bundle);
            madeProgress = true;
            break;
          }
        }
      }
    }

    if (bytes <= ASSISTANT_CONTEXT_BOUNDS.MAX_SERIALIZED_CONTEXT_BYTES) {
      return;
    }
  }
}

function inspectUnexpectedSnapshotFields(snap: Record<string, unknown>, counters: CounterBag): void {
  for (const [key, value] of Object.entries(snap)) {
    if (PERFORMANCE_SNAPSHOT_ALLOWLIST.has(key)) continue;
    if (typeof value === 'string' && hasSensitiveCredential(value)) {
      counters.sensitiveFieldsOmittedCount += 1;
    } else if (isObj(value)) {
      for (const nested of Object.values(value)) {
        if (typeof nested === 'string' && hasSensitiveCredential(nested)) {
          counters.sensitiveFieldsOmittedCount += 1;
          break;
        }
      }
    }
  }
}

/**
 * Assemble a bounded, deterministic, read-only context bundle for the future
 * ORBIT Advanced Assistant.
 *
 * Fail-closed: throws `ProfileCapabilityError` unless the current profile
 * grants both `assistant` and `advancedRelations` capabilities.
 */
export function buildAssistantContext(
  data: Readonly<AppData>,
  request: AssistantContextRequest,
): AssistantContextBundle {
  // 1. Fail-closed local capability policy check (NOT a native security boundary)
  assertProfileCapability(data.settings.profile, 'assistant');
  assertProfileCapability(data.settings.profile, 'advancedRelations');

  // 2. Deterministic clock and calendar date
  const now = isFiniteNum(request?.now) ? request.now : Date.now();
  const today: DateKey =
    typeof request?.today === 'string' && isValidKey(request.today) ? request.today : toKey(now);

  // 3. Bounded query tokenization & explicit selection sanitization
  const queryInfo = tokenizeQuery(request?.query);
  const explicitSelection = sanitizeExplicitSelections(request?.selectedEntities);
  const explicitByKind = new Map<AssistantEntityKind, Set<string>>();
  for (const ref of explicitSelection.refs) {
    let set = explicitByKind.get(ref.kind);
    if (!set) {
      set = new Set<string>();
      explicitByKind.set(ref.kind, set);
    }
    set.add(ref.id);
  }
  const isExplicit = (kind: AssistantEntityKind, id: string): boolean =>
    explicitByKind.get(kind)?.has(id) === true;

  const counters: CounterBag = {
    fieldTruncatedCount: 0,
    collectionCapDroppedCount: 0,
    sensitiveRecordsOmittedCount: 0,
    sensitiveFieldsOmittedCount: 0,
    danglingReferencesIgnoredCount: 0,
  };

  // 4. Single linear pass per collection to index valid, allowlisted, non-secret-titled current records
  const safeProjects = new Map<string, Project>();
  for (const p of data.projects ?? []) {
    if (!isObj(p)) continue;
    const rawId = p.id;
    const rawName = p.name;
    if (
      (typeof rawId === 'string' && hasSensitiveCredential(rawId)) ||
      (typeof rawName === 'string' && hasSensitiveCredential(rawName))
    ) {
      counters.sensitiveRecordsOmittedCount += 1;
      continue;
    }
    if (
      !isSafeIdentifier(rawId) ||
      typeof rawName !== 'string' ||
      !rawName.trim() ||
      !PROJECT_STATUS_SET.has(p.status as string) ||
      !PRIORITY_SET.has(p.priority as string) ||
      typeof p.archived !== 'boolean' ||
      !isFiniteNum(p.createdAt) ||
      !isFiniteNum(p.updatedAt)
    ) {
      continue;
    }
    safeProjects.set(rawId.trim(), p as Project);
  }

  const safeTasks = new Map<string, Task>();
  const tasksByProject = new Map<string, Task[]>();
  for (const t of data.tasks ?? []) {
    if (!isObj(t)) continue;
    const rawId = t.id;
    const rawTitle = t.title;
    if (
      (typeof rawId === 'string' && hasSensitiveCredential(rawId)) ||
      (typeof rawTitle === 'string' && hasSensitiveCredential(rawTitle))
    ) {
      counters.sensitiveRecordsOmittedCount += 1;
      continue;
    }
    if (
      !isSafeIdentifier(rawId) ||
      typeof rawTitle !== 'string' ||
      !rawTitle.trim() ||
      !PRIORITY_SET.has(t.priority as string) ||
      !TASK_STATUS_SET.has(t.status as string) ||
      !isFiniteNum(t.createdAt) ||
      !isFiniteNum(t.updatedAt)
    ) {
      continue;
    }
    const cleanId = rawId.trim();
    safeTasks.set(cleanId, t as Task);
    if (typeof t.projectId === 'string') {
      const projId = t.projectId.trim();
      if (safeProjects.has(projId)) {
        let bucket = tasksByProject.get(projId);
        if (!bucket) {
          bucket = [];
          tasksByProject.set(projId, bucket);
        }
        bucket.push(t as Task);
      }
    }
  }

  const safeNotes = new Map<string, Note>();
  for (const n of data.notes ?? []) {
    if (!isObj(n)) continue;
    const rawId = n.id;
    const rawTitle = n.title;
    if (
      (typeof rawId === 'string' && hasSensitiveCredential(rawId)) ||
      (typeof rawTitle === 'string' && hasSensitiveCredential(rawTitle))
    ) {
      counters.sensitiveRecordsOmittedCount += 1;
      continue;
    }
    if (
      !isSafeIdentifier(rawId) ||
      typeof rawTitle !== 'string' ||
      !Array.isArray(n.tags) ||
      typeof n.pinned !== 'boolean' ||
      !isFiniteNum(n.createdAt) ||
      !isFiniteNum(n.updatedAt)
    ) {
      continue;
    }
    safeNotes.set(rawId.trim(), n as Note);
  }

  const safeGoals = new Map<string, Goal>();
  for (const g of data.goals ?? []) {
    if (!isObj(g)) continue;
    const rawId = g.id;
    const rawTitle = g.title;
    if (
      (typeof rawId === 'string' && hasSensitiveCredential(rawId)) ||
      (typeof rawTitle === 'string' && hasSensitiveCredential(rawTitle))
    ) {
      counters.sensitiveRecordsOmittedCount += 1;
      continue;
    }
    if (
      !isSafeIdentifier(rawId) ||
      typeof rawTitle !== 'string' ||
      !rawTitle.trim() ||
      !isFiniteNum(g.target) ||
      g.target <= 0 ||
      !isFiniteNum(g.current) ||
      g.current < 0 ||
      !isFiniteNum(g.createdAt) ||
      !isFiniteNum(g.updatedAt)
    ) {
      continue;
    }
    safeGoals.set(rawId.trim(), g as Goal);
  }

  const safeRecurring = new Map<string, RecurringTask>();
  for (const rt of data.recurringTasks ?? []) {
    if (!isObj(rt)) continue;
    const rawId = rt.id;
    const rawTitle = rt.title;
    if (
      (typeof rawId === 'string' && hasSensitiveCredential(rawId)) ||
      (typeof rawTitle === 'string' && hasSensitiveCredential(rawTitle))
    ) {
      counters.sensitiveRecordsOmittedCount += 1;
      continue;
    }
    if (
      !isSafeIdentifier(rawId) ||
      typeof rawTitle !== 'string' ||
      !rawTitle.trim() ||
      !PRIORITY_SET.has(rt.priority as string) ||
      !RECURRENCE_FREQ_SET.has(rt.freq as string) ||
      !RECURRENCE_STATUS_SET.has(rt.status as string) ||
      !isValidKey(rt.startDate) ||
      !isFiniteNum(rt.createdAt) ||
      !isFiniteNum(rt.updatedAt)
    ) {
      continue;
    }
    safeRecurring.set(rawId.trim(), rt as RecurringTask);
  }

  const safeFocusSessions = new Map<string, FocusSession>();
  const focusByTask = new Map<string, FocusSession[]>();
  for (const s of data.focusSessions ?? []) {
    if (!isObj(s)) continue;
    const rawId = s.id;
    if (typeof rawId === 'string' && hasSensitiveCredential(rawId)) {
      counters.sensitiveRecordsOmittedCount += 1;
      continue;
    }
    if (
      !isSafeIdentifier(rawId) ||
      !FOCUS_MODE_SET.has(s.mode as string) ||
      !isFiniteNum(s.durationMs) ||
      s.durationMs < 0 ||
      !isFiniteNum(s.startedAt) ||
      !isFiniteNum(s.completedAt)
    ) {
      continue;
    }
    const cleanId = rawId.trim();
    safeFocusSessions.set(cleanId, s as FocusSession);
    if (typeof s.taskId === 'string') {
      const taskId = s.taskId.trim();
      if (safeTasks.has(taskId)) {
        let bucket = focusByTask.get(taskId);
        if (!bucket) {
          bucket = [];
          focusByTask.set(taskId, bucket);
        }
        bucket.push(s as FocusSession);
      }
    }
  }

  // 5. Retrieve approved persistent memories STRICTLY via retrieveMemoriesForContext()
  // Never access data.memories or data.memoryTombstones directly.
  const memoryIncluded = data.settings.memoryEnabled === true;
  const approvedMemories: AssistantMemoryEntry[] = memoryIncluded
    ? retrieveMemoriesForContext(data as AppData)
    : [];

  const safeMemories = new Map<string, AssistantMemoryEntry>();
  for (const m of approvedMemories) {
    if (!isObj(m) || !isObj(m.provenance)) continue;
    const anySecret =
      (typeof m.id === 'string' && hasSensitiveCredential(m.id)) ||
      (typeof m.title === 'string' && hasSensitiveCredential(m.title)) ||
      (typeof m.content === 'string' && hasSensitiveCredential(m.content)) ||
      (typeof m.category === 'string' && hasSensitiveCredential(m.category)) ||
      (typeof m.provenance.origin === 'string' && hasSensitiveCredential(m.provenance.origin)) ||
      (Array.isArray(m.tags) && m.tags.some((tag) => typeof tag === 'string' && hasSensitiveCredential(tag)));
    if (anySecret) {
      counters.sensitiveRecordsOmittedCount += 1;
      continue;
    }
    if (
      !isSafeIdentifier(m.id) ||
      typeof m.title !== 'string' ||
      !m.title.trim() ||
      typeof m.content !== 'string' ||
      !m.content.trim() ||
      !isValidMemoryCategory(m.category) ||
      !MEMORY_SOURCE_KIND_SET.has(m.provenance.kind as string) ||
      typeof m.provenance.origin !== 'string' ||
      !isFiniteNum(m.updatedAt)
    ) {
      continue;
    }
    safeMemories.set(m.id.trim(), m);
  }

  const resolveValidMemoryEntityRef = (ref: unknown): MemoryEntityRef | null => {
    if (!isObj(ref)) return null;
    if (typeof ref.kind !== 'string' || !MEMORY_ENTITY_KIND_SET.has(ref.kind)) return null;
    if (!isSafeIdentifier(ref.id)) return null;
    const kind = ref.kind as MemoryEntityKind;
    const id = ref.id.trim();
    switch (kind) {
      case 'task':
        return safeTasks.has(id) ? { kind, id } : null;
      case 'project':
        return safeProjects.has(id) ? { kind, id } : null;
      case 'note':
        return safeNotes.has(id) ? { kind, id } : null;
      case 'goal':
        return safeGoals.has(id) ? { kind, id } : null;
      case 'recurring_task':
        return safeRecurring.has(id) ? { kind, id } : null;
    }
  };

  // 6. Score primary candidates (explicit + query_match)
  const taskCandidates = new Map<string, RankedCandidate<Task>>();
  const projectCandidates = new Map<string, RankedCandidate<Project>>();
  const noteCandidates = new Map<string, RankedCandidate<Note>>();
  const goalCandidates = new Map<string, RankedCandidate<Goal>>();
  const recurringCandidates = new Map<string, RankedCandidate<RecurringTask>>();
  const memoryCandidates = new Map<string, RankedCandidate<AssistantMemoryEntry>>();
  const focusCandidates = new Map<string, RankedCandidate<FocusSession>>();

  const tokens = queryInfo.normalizedTokens;

  for (const [id, p] of safeProjects) {
    const explicit = isExplicit('project', id);
    const body = typeof p.description === 'string' && !hasSensitiveCredential(p.description) ? p.description : '';
    const deadlineMeta = isValidKey(p.deadline) ? [p.deadline] : [];
    const score = scoreFieldTokens(tokens, {
      primary: p.name,
      metadata: [p.status, p.priority, p.archived ? 'archived' : 'active', ...deadlineMeta],
      body,
    });
    if (explicit || score > 0) {
      upsertCandidate(projectCandidates, {
        item: p,
        id,
        tier: explicit ? 3 : 2,
        reason: explicit ? 'explicit' : 'query_match',
        score,
        recency: p.updatedAt,
      });
    }
  }

  for (const [id, t] of safeTasks) {
    const explicit = isExplicit('task', id);
    const body = typeof t.description === 'string' && !hasSensitiveCredential(t.description) ? t.description : '';
    const validDueDate = isValidKey(t.dueDate) ? t.dueDate : null;
    const overdue = !isDone(t) && validDueDate !== null && validDueDate < today;
    const meta: string[] = [t.status, t.priority];
    if (validDueDate) meta.push(validDueDate);
    if (overdue) meta.push('overdue', 'atrasada', 'atrasadas');
    if (validDueDate === today && !isDone(t)) meta.push('today', 'hoje');
    const score = scoreFieldTokens(tokens, {
      primary: t.title,
      metadata: meta,
      body,
    });
    if (explicit || score > 0) {
      upsertCandidate(taskCandidates, {
        item: t,
        id,
        tier: explicit ? 3 : 2,
        reason: explicit ? 'explicit' : 'query_match',
        score,
        recency: t.updatedAt,
      });
    }
  }

  for (const [id, n] of safeNotes) {
    const explicit = isExplicit('note', id);
    const body = typeof n.content === 'string' && !hasSensitiveCredential(n.content) ? n.content : '';
    const safeTagStrings = n.tags.filter(
      (tag): tag is string => typeof tag === 'string' && !hasSensitiveCredential(tag),
    );
    const score = scoreFieldTokens(tokens, {
      primary: n.title,
      tags: safeTagStrings,
      body,
    });
    if (explicit || score > 0) {
      upsertCandidate(noteCandidates, {
        item: n,
        id,
        tier: explicit ? 3 : 2,
        reason: explicit ? 'explicit' : 'query_match',
        score,
        recency: n.updatedAt,
      });
    }
  }

  for (const [id, g] of safeGoals) {
    const explicit = isExplicit('goal', id);
    const body = typeof g.description === 'string' && !hasSensitiveCredential(g.description) ? g.description : '';
    const validTargetDate = isValidKey(g.targetDate) ? g.targetDate : null;
    const status = goalStatus({ ...g, targetDate: validTargetDate }, today);
    const meta: string[] = [status];
    if (typeof g.unit === 'string' && g.unit.trim() && !hasSensitiveCredential(g.unit)) {
      meta.push(g.unit.trim());
    }
    if (validTargetDate) meta.push(validTargetDate);
    const score = scoreFieldTokens(tokens, {
      primary: g.title,
      metadata: meta,
      body,
    });
    if (explicit || score > 0) {
      upsertCandidate(goalCandidates, {
        item: g,
        id,
        tier: explicit ? 3 : 2,
        reason: explicit ? 'explicit' : 'query_match',
        score,
        recency: g.updatedAt,
      });
    }
  }

  for (const [id, rt] of safeRecurring) {
    const explicit = isExplicit('recurring_task', id);
    const body = typeof rt.description === 'string' && !hasSensitiveCredential(rt.description) ? rt.description : '';
    const score = scoreFieldTokens(tokens, {
      primary: rt.title,
      metadata: [rt.freq, rt.status, rt.priority],
      body,
    });
    if (explicit || score > 0) {
      upsertCandidate(recurringCandidates, {
        item: rt,
        id,
        tier: explicit ? 3 : 2,
        reason: explicit ? 'explicit' : 'query_match',
        score,
        recency: rt.updatedAt,
      });
    }
  }

  for (const [id, m] of safeMemories) {
    const explicit = isExplicit('memory', id);
    const score = scoreFieldTokens(tokens, {
      primary: m.title,
      tags: m.tags,
      metadata: [m.category],
      body: m.content,
    });
    if (explicit || score > 0) {
      upsertCandidate(memoryCandidates, {
        item: m,
        id,
        tier: explicit ? 3 : 2,
        reason: explicit ? 'explicit' : 'query_match',
        score,
        recency: m.updatedAt,
      });
    }
  }

  for (const [id, s] of safeFocusSessions) {
    const explicit = isExplicit('focus_session', id);
    if (explicit) {
      upsertCandidate(focusCandidates, {
        item: s,
        id,
        tier: 3,
        reason: 'explicit',
        score: 0,
        recency: s.completedAt,
      });
    } else if (queryInfo.includesFocusIntent) {
      const linkedTask =
        typeof s.taskId === 'string' ? safeTasks.get(s.taskId.trim()) : undefined;
      const taskScore = linkedTask
        ? scoreFieldTokens(tokens, { primary: linkedTask.title })
        : 0;
      upsertCandidate(focusCandidates, {
        item: s,
        id,
        tier: 2,
        reason: taskScore > 0 ? 'query_match' : 'intent_slice',
        score: taskScore,
        recency: s.completedAt,
      });
    }
  }

  // Snapshot primary selected sets BEFORE 1-hop relationship expansion
  const primaryProjects = [...projectCandidates.values()].sort(compareRanked).slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_PROJECTS);
  const primaryTasks = [...taskCandidates.values()].sort(compareRanked).slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_TASKS);
  const primaryRecurring = [...recurringCandidates.values()].sort(compareRanked).slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_RECURRING_TASKS);
  const primaryFocus = [...focusCandidates.values()].sort(compareRanked).slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_FOCUS_SESSIONS);
  const primaryMemories = [...memoryCandidates.values()].sort(compareRanked).slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_MEMORIES);

  // Bidirectional Memory discovery for primary selected entities
  const primaryEntityKeys = new Set<string>();
  for (const c of primaryTasks) primaryEntityKeys.add(`task:${c.id}`);
  for (const c of primaryProjects) primaryEntityKeys.add(`project:${c.id}`);
  for (const c of [...noteCandidates.values()].sort(compareRanked).slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_NOTES)) {
    primaryEntityKeys.add(`note:${c.id}`);
  }
  for (const c of [...goalCandidates.values()].sort(compareRanked).slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_GOALS)) {
    primaryEntityKeys.add(`goal:${c.id}`);
  }
  for (const c of primaryRecurring) primaryEntityKeys.add(`recurring_task:${c.id}`);

  const candidateEdges: AssistantRelationshipEdge[] = [];
  const addEdge = (
    from: AssistantEntityRef,
    to: AssistantEntityRef,
    relation: AssistantRelationshipType,
  ) => {
    candidateEdges.push({
      from: { kind: from.kind, id: from.id },
      to: { kind: to.kind, id: to.id },
      relation,
    });
  };

  for (const [id, m] of safeMemories) {
    const validRef = resolveValidMemoryEntityRef(m.entityRef);
    if (validRef) {
      const targetKey = `${validRef.kind}:${validRef.id}`;
      if (primaryEntityKeys.has(targetKey)) {
        upsertCandidate(memoryCandidates, {
          item: m,
          id,
          tier: 1,
          reason: 'relationship',
          score: 0,
          recency: m.updatedAt,
        });
        addEdge(
          { kind: 'memory', id },
          { kind: validRef.kind, id: validRef.id },
          'memory_references_entity',
        );
      }
    }
  }

  // 7. 1-hop relationship resolution from primary items

  // 7a. Matched Project -> up to MAX_TASKS_PER_PROJECT tasks
  for (const projEntry of primaryProjects) {
    const owned = tasksByProject.get(projEntry.id);
    if (!owned || owned.length === 0) continue;
    const sortedOwned = [...owned].sort((a, b) => {
      const openDiff = Number(isDone(a)) - Number(isDone(b));
      if (openDiff !== 0) return openDiff;
      const dueA = isValidKey(a.dueDate) ? a.dueDate : '9999-99-99';
      const dueB = isValidKey(b.dueDate) ? b.dueDate : '9999-99-99';
      const dueDiff = compareAscii(dueA, dueB);
      if (dueDiff !== 0) return dueDiff;
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return compareAscii(a.id.trim(), b.id.trim());
    });
    for (const task of sortedOwned.slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_TASKS_PER_PROJECT)) {
      const taskId = task.id.trim();
      upsertCandidate(taskCandidates, {
        item: task,
        id: taskId,
        tier: 1,
        reason: 'relationship',
        score: 0,
        recency: task.updatedAt,
      });
      addEdge(
        { kind: 'project', id: projEntry.id },
        { kind: 'task', id: taskId },
        'project_has_task',
      );
    }
  }

  // 7b. Matched Task -> its Project + up to MAX_FOCUS_SESSIONS_PER_TASK linked FocusSessions
  for (const taskEntry of primaryTasks) {
    const task = taskEntry.item;
    if (typeof task.projectId === 'string') {
      const projId = task.projectId.trim();
      const proj = safeProjects.get(projId);
      if (proj) {
        upsertCandidate(projectCandidates, {
          item: proj,
          id: projId,
          tier: 1,
          reason: 'relationship',
          score: 0,
          recency: proj.updatedAt,
        });
        addEdge(
          { kind: 'task', id: taskEntry.id },
          { kind: 'project', id: projId },
          'task_belongs_to_project',
        );
      }
    }

    const linkedFocus = focusByTask.get(taskEntry.id);
    if (linkedFocus && linkedFocus.length > 0) {
      const recentFocus = [...linkedFocus]
        .sort((a, b) => b.completedAt - a.completedAt || compareAscii(a.id.trim(), b.id.trim()))
        .slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_FOCUS_SESSIONS_PER_TASK);
      for (const s of recentFocus) {
        const focusId = s.id.trim();
        upsertCandidate(focusCandidates, {
          item: s,
          id: focusId,
          tier: 1,
          reason: 'relationship',
          score: 0,
          recency: s.completedAt,
        });
        addEdge(
          { kind: 'focus_session', id: focusId },
          { kind: 'task', id: taskEntry.id },
          'focus_session_for_task',
        );
      }
    }
  }

  // 7c. Matched RecurringTask -> its Project
  for (const rtEntry of primaryRecurring) {
    const rt = rtEntry.item;
    if (typeof rt.projectId === 'string') {
      const projId = rt.projectId.trim();
      const proj = safeProjects.get(projId);
      if (proj) {
        upsertCandidate(projectCandidates, {
          item: proj,
          id: projId,
          tier: 1,
          reason: 'relationship',
          score: 0,
          recency: proj.updatedAt,
        });
        addEdge(
          { kind: 'recurring_task', id: rtEntry.id },
          { kind: 'project', id: projId },
          'recurring_task_belongs_to_project',
        );
      }
    }
  }

  // 7d. Matched FocusSession -> its Task ONLY (never infer a Project)
  for (const focusEntry of primaryFocus) {
    const s = focusEntry.item;
    if (typeof s.taskId === 'string') {
      const taskId = s.taskId.trim();
      const linkedTask = safeTasks.get(taskId);
      if (linkedTask) {
        upsertCandidate(taskCandidates, {
          item: linkedTask,
          id: taskId,
          tier: 1,
          reason: 'relationship',
          score: 0,
          recency: linkedTask.updatedAt,
        });
        addEdge(
          { kind: 'focus_session', id: focusEntry.id },
          { kind: 'task', id: taskId },
          'focus_session_for_task',
        );
      }
    }
  }

  // 7e. Matched Memory -> its referenced entity (only when exact kind + ID exists)
  for (const memEntry of primaryMemories) {
    const validRef = resolveValidMemoryEntityRef(memEntry.item.entityRef);
    if (!validRef) continue;
    addEdge(
      { kind: 'memory', id: memEntry.id },
      { kind: validRef.kind, id: validRef.id },
      'memory_references_entity',
    );
    switch (validRef.kind) {
      case 'task': {
        const t = safeTasks.get(validRef.id)!;
        upsertCandidate(taskCandidates, { item: t, id: validRef.id, tier: 1, reason: 'relationship', score: 0, recency: t.updatedAt });
        break;
      }
      case 'project': {
        const p = safeProjects.get(validRef.id)!;
        upsertCandidate(projectCandidates, { item: p, id: validRef.id, tier: 1, reason: 'relationship', score: 0, recency: p.updatedAt });
        break;
      }
      case 'note': {
        const n = safeNotes.get(validRef.id)!;
        upsertCandidate(noteCandidates, { item: n, id: validRef.id, tier: 1, reason: 'relationship', score: 0, recency: n.updatedAt });
        break;
      }
      case 'goal': {
        const g = safeGoals.get(validRef.id)!;
        upsertCandidate(goalCandidates, { item: g, id: validRef.id, tier: 1, reason: 'relationship', score: 0, recency: g.updatedAt });
        break;
      }
      case 'recurring_task': {
        const rt = safeRecurring.get(validRef.id)!;
        upsertCandidate(recurringCandidates, { item: rt, id: validRef.id, tier: 1, reason: 'relationship', score: 0, recency: rt.updatedAt });
        break;
      }
    }
  }

  // 8. Apply per-collection caps deterministically
  const boundedTasks = takeTopBounded(taskCandidates, ASSISTANT_CONTEXT_BOUNDS.MAX_TASKS);
  const boundedProjects = takeTopBounded(projectCandidates, ASSISTANT_CONTEXT_BOUNDS.MAX_PROJECTS);
  const boundedNotes = takeTopBounded(noteCandidates, ASSISTANT_CONTEXT_BOUNDS.MAX_NOTES);
  const boundedGoals = takeTopBounded(goalCandidates, ASSISTANT_CONTEXT_BOUNDS.MAX_GOALS);
  const boundedRecurring = takeTopBounded(recurringCandidates, ASSISTANT_CONTEXT_BOUNDS.MAX_RECURRING_TASKS);
  const boundedMemories = takeTopBounded(memoryCandidates, ASSISTANT_CONTEXT_BOUNDS.MAX_MEMORIES);
  const boundedFocus = takeTopBounded(focusCandidates, ASSISTANT_CONTEXT_BOUNDS.MAX_FOCUS_SESSIONS);

  counters.collectionCapDroppedCount +=
    boundedTasks.droppedCount +
    boundedProjects.droppedCount +
    boundedNotes.droppedCount +
    boundedGoals.droppedCount +
    boundedRecurring.droppedCount +
    boundedMemories.droppedCount +
    boundedFocus.droppedCount;

  // 9. Intent-gated recent Activity slice (strict Activity.kind + field validation)
  let selectedActivity: RankedCandidate<Activity>[] = [];
  if (queryInfo.includesRecentActivityIntent) {
    const actMap = new Map<string, RankedCandidate<Activity>>();
    for (const a of data.activity ?? []) {
      if (!isObj(a)) continue;
      const rawId = a.id;
      const rawKind = a.kind;
      const rawVerb = a.verb;
      const rawLabel = a.label;
      if (
        (typeof rawId === 'string' && hasSensitiveCredential(rawId)) ||
        (typeof rawKind === 'string' && hasSensitiveCredential(rawKind)) ||
        (typeof rawVerb === 'string' && hasSensitiveCredential(rawVerb)) ||
        (typeof rawLabel === 'string' && hasSensitiveCredential(rawLabel))
      ) {
        counters.sensitiveRecordsOmittedCount += 1;
        continue;
      }
      if (
        !isSafeIdentifier(rawId) ||
        typeof rawKind !== 'string' ||
        !ACTIVITY_KIND_SET.has(rawKind as ActivityKind) ||
        typeof rawVerb !== 'string' ||
        !rawVerb.trim() ||
        (rawLabel !== undefined && rawLabel !== null && typeof rawLabel !== 'string') ||
        !isFiniteNum(a.at)
      ) {
        continue;
      }
      const cleanId = rawId.trim();
      const labelText = typeof rawLabel === 'string' ? rawLabel : '';
      const score = scoreFieldTokens(tokens, {
        primary: labelText,
        metadata: [rawKind, rawVerb],
      });
      upsertCandidate(actMap, {
        item: a as Activity,
        id: cleanId,
        tier: 2,
        reason: score > 0 ? 'query_match' : 'intent_slice',
        score,
        recency: a.at,
      });
    }
    const boundedAct = takeTopBounded(actMap, ASSISTANT_CONTEXT_BOUNDS.MAX_ACTIVITY);
    selectedActivity = boundedAct.selected;
    counters.collectionCapDroppedCount += boundedAct.droppedCount;
  }

  // 10. Intent-gated Performance Snapshots (explicitly validated & allowlisted)
  let selectedSnapshots: PerformanceSnapshot[] = [];
  if (queryInfo.includesPerformanceIntent) {
    const validSnaps: PerformanceSnapshot[] = [];
    for (const snap of data.performanceHistory ?? []) {
      if (!isObj(snap)) continue;
      if (!isValidKey(snap.date)) {
        if (typeof snap.date === 'string' && hasSensitiveCredential(snap.date)) {
          counters.sensitiveRecordsOmittedCount += 1;
        }
        continue;
      }
      inspectUnexpectedSnapshotFields(snap, counters);
      validSnaps.push(snap as unknown as PerformanceSnapshot);
    }
    const sortedSnaps = validSnaps.sort((a, b) => compareAscii(b.date, a.date));
    if (sortedSnaps.length > ASSISTANT_CONTEXT_BOUNDS.MAX_PERFORMANCE_SNAPSHOTS) {
      counters.collectionCapDroppedCount +=
        sortedSnaps.length - ASSISTANT_CONTEXT_BOUNDS.MAX_PERFORMANCE_SNAPSHOTS;
    }
    selectedSnapshots = sortedSnaps.slice(0, ASSISTANT_CONTEXT_BOUNDS.MAX_PERFORMANCE_SNAPSHOTS);
  }

  // 11. Project into bounded, explicitly allowlisted DTOs (zero raw spreads)
  const safeTasksList = [...safeTasks.values()];

  const tasksOut: AssistantTaskContextItem[] = boundedTasks.selected.map((entry) => {
    const t = entry.item;
    const truncatedFields: string[] = [];
    const omittedSensitiveFields: string[] = [];
    const title = safeTitle(t.title, 'title', truncatedFields, counters);
    const descriptionExcerpt = safeExcerpt(
      t.description,
      ASSISTANT_CONTEXT_BOUNDS.MAX_EXCERPT_CHARS,
      'description',
      truncatedFields,
      omittedSensitiveFields,
      counters,
    );
    const dueDate = safeDateKeyField(t.dueDate, 'dueDate', omittedSensitiveFields, counters);

    let resolvedProjectId: string | null = null;
    if (t.projectId !== null && t.projectId !== undefined) {
      if (typeof t.projectId === 'string' && hasSensitiveCredential(t.projectId)) {
        omittedSensitiveFields.push('projectId');
        counters.sensitiveFieldsOmittedCount += 1;
      } else if (isSafeIdentifier(t.projectId) && safeProjects.has(t.projectId.trim())) {
        resolvedProjectId = t.projectId.trim();
        addEdge(
          { kind: 'task', id: entry.id },
          { kind: 'project', id: resolvedProjectId },
          'task_belongs_to_project',
        );
      } else {
        counters.danglingReferencesIgnoredCount += 1;
      }
    }

    let resolvedRecurrenceId: string | null = null;
    if (t.recurrenceId !== null && t.recurrenceId !== undefined) {
      if (typeof t.recurrenceId === 'string' && hasSensitiveCredential(t.recurrenceId)) {
        omittedSensitiveFields.push('recurrenceId');
        counters.sensitiveFieldsOmittedCount += 1;
      } else if (isSafeIdentifier(t.recurrenceId) && safeRecurring.has(t.recurrenceId.trim())) {
        resolvedRecurrenceId = t.recurrenceId.trim();
      } else {
        counters.danglingReferencesIgnoredCount += 1;
      }
    }

    const resolvedOccurrenceDate = safeDateKeyField(
      t.occurrenceDate,
      'occurrenceDate',
      omittedSensitiveFields,
      counters,
    );

    return {
      id: entry.id,
      title,
      descriptionExcerpt,
      priority: t.priority as Priority,
      status: t.status as TaskStatus,
      dueDate,
      isOverdue: !isDone(t) && dueDate !== null && dueDate < today,
      projectId: resolvedProjectId,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      completedAt: safeNullableFiniteNumber(t.completedAt),
      recurrenceId: resolvedRecurrenceId,
      occurrenceDate: resolvedOccurrenceDate,
      provenance: {
        sourceCollection: 'tasks',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: t.updatedAt,
      },
      truncatedFields,
      omittedSensitiveFields,
    };
  });

  const projectsOut: AssistantProjectContextItem[] = boundedProjects.selected.map((entry) => {
    const p = entry.item;
    const truncatedFields: string[] = [];
    const omittedSensitiveFields: string[] = [];
    const name = safeTitle(p.name, 'name', truncatedFields, counters);
    const descriptionExcerpt = safeExcerpt(
      p.description,
      ASSISTANT_CONTEXT_BOUNDS.MAX_EXCERPT_CHARS,
      'description',
      truncatedFields,
      omittedSensitiveFields,
      counters,
    );
    const rawProgress = projectProgress(entry.id, safeTasksList, today);
    return {
      id: entry.id,
      name,
      descriptionExcerpt,
      status: p.status as ProjectStatus,
      priority: p.priority as Priority,
      startDate: safeDateKeyField(p.startDate, 'startDate', omittedSensitiveFields, counters),
      deadline: safeDateKeyField(p.deadline, 'deadline', omittedSensitiveFields, counters),
      archived: Boolean(p.archived),
      progress: {
        total: rawProgress.total,
        done: rawProgress.done,
        inProgress: rawProgress.inProgress,
        overdue: rawProgress.overdue,
        percent: rawProgress.percent,
      },
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      provenance: {
        sourceCollection: 'projects',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: p.updatedAt,
      },
      truncatedFields,
      omittedSensitiveFields,
    };
  });

  const notesOut: AssistantNoteContextItem[] = boundedNotes.selected.map((entry) => {
    const n = entry.item;
    const truncatedFields: string[] = [];
    const omittedSensitiveFields: string[] = [];
    const title = safeTitle(n.title, 'title', truncatedFields, counters);
    const contentExcerpt = safeExcerpt(
      n.content,
      ASSISTANT_CONTEXT_BOUNDS.MAX_NOTE_EXCERPT_CHARS,
      'content',
      truncatedFields,
      omittedSensitiveFields,
      counters,
    );
    const tagRes = sanitizeTags(n.tags, counters);
    if (tagRes.truncated) truncatedFields.push('tags');
    if (tagRes.omittedSensitive) omittedSensitiveFields.push('tags');
    return {
      id: entry.id,
      title,
      contentExcerpt,
      tags: tagRes.tags,
      pinned: Boolean(n.pinned),
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
      provenance: {
        sourceCollection: 'notes',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: n.updatedAt,
      },
      truncatedFields,
      omittedSensitiveFields,
    };
  });

  const goalsOut: AssistantGoalContextItem[] = boundedGoals.selected.map((entry) => {
    const g = entry.item;
    const truncatedFields: string[] = [];
    const omittedSensitiveFields: string[] = [];
    const title = safeTitle(g.title, 'title', truncatedFields, counters);
    const descriptionExcerpt = safeExcerpt(
      g.description,
      ASSISTANT_CONTEXT_BOUNDS.MAX_EXCERPT_CHARS,
      'description',
      truncatedFields,
      omittedSensitiveFields,
      counters,
    );
    const targetDate = safeDateKeyField(g.targetDate, 'targetDate', omittedSensitiveFields, counters);
    let unit: string | null = null;
    if (typeof g.unit === 'string' && g.unit.trim()) {
      if (hasSensitiveCredential(g.unit)) {
        omittedSensitiveFields.push('unit');
        counters.sensitiveFieldsOmittedCount += 1;
      } else {
        const clippedUnit = clipText(g.unit, ASSISTANT_CONTEXT_BOUNDS.MAX_TAG_CHARS);
        if (clippedUnit.truncated) {
          truncatedFields.push('unit');
          counters.fieldTruncatedCount += 1;
        }
        unit = clippedUnit.text || null;
      }
    }
    return {
      id: entry.id,
      title,
      descriptionExcerpt,
      targetDate,
      target: g.target,
      current: g.current,
      unit,
      percent: goalPercent(g),
      goalStatus: goalStatus({ ...g, targetDate }, today),
      createdAt: g.createdAt,
      updatedAt: g.updatedAt,
      completedAt: safeNullableFiniteNumber(g.completedAt),
      provenance: {
        sourceCollection: 'goals',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: g.updatedAt,
      },
      truncatedFields,
      omittedSensitiveFields,
    };
  });

  const recurringOut: AssistantRecurringTaskContextItem[] = boundedRecurring.selected.map((entry) => {
    const rt = entry.item;
    const truncatedFields: string[] = [];
    const omittedSensitiveFields: string[] = [];
    const title = safeTitle(rt.title, 'title', truncatedFields, counters);
    const descriptionExcerpt = safeExcerpt(
      rt.description,
      ASSISTANT_CONTEXT_BOUNDS.MAX_EXCERPT_CHARS,
      'description',
      truncatedFields,
      omittedSensitiveFields,
      counters,
    );
    let resolvedProjectId: string | null = null;
    if (rt.projectId !== null && rt.projectId !== undefined) {
      if (typeof rt.projectId === 'string' && hasSensitiveCredential(rt.projectId)) {
        omittedSensitiveFields.push('projectId');
        counters.sensitiveFieldsOmittedCount += 1;
      } else if (isSafeIdentifier(rt.projectId) && safeProjects.has(rt.projectId.trim())) {
        resolvedProjectId = rt.projectId.trim();
        addEdge(
          { kind: 'recurring_task', id: entry.id },
          { kind: 'project', id: resolvedProjectId },
          'recurring_task_belongs_to_project',
        );
      } else {
        counters.danglingReferencesIgnoredCount += 1;
      }
    }
    const cleanWeekDays = safeWeekDays(rt.weekDays);
    const cleanMonthDay = safeMonthDay(rt.monthDay);
    const cleanEndDate = safeDateKeyField(rt.endDate, 'endDate', omittedSensitiveFields, counters);
    const sanitizedRtForCalc: RecurringTask = {
      id: entry.id,
      title,
      description: '',
      priority: rt.priority as Priority,
      projectId: resolvedProjectId,
      freq: rt.freq as RecurrenceFreq,
      weekDays: cleanWeekDays,
      monthDay: cleanMonthDay,
      startDate: rt.startDate,
      endDate: cleanEndDate,
      status: rt.status as RecurrenceStatus,
      createdAt: rt.createdAt,
      updatedAt: rt.updatedAt,
      occurrences: isObj(rt.occurrences) ? rt.occurrences : {},
      completedAt: isObj(rt.completedAt) ? rt.completedAt : {},
    };
    const nextOccRes = computeBoundedNextOccurrence(sanitizedRtForCalc, today);
    if (nextOccRes.truncated) {
      truncatedFields.push('nextOccurrence');
      counters.fieldTruncatedCount += 1;
    }
    const streakRes = computeBoundedCurrentStreak(sanitizedRtForCalc, today);
    if (streakRes.truncated) {
      truncatedFields.push('currentStreak');
      counters.fieldTruncatedCount += 1;
    }
    return {
      id: entry.id,
      title,
      descriptionExcerpt,
      priority: rt.priority as Priority,
      projectId: resolvedProjectId,
      freq: rt.freq as RecurrenceFreq,
      weekDays: cleanWeekDays,
      monthDay: cleanMonthDay,
      startDate: rt.startDate,
      endDate: cleanEndDate,
      status: rt.status as RecurrenceStatus,
      nextOccurrence: nextOccRes.value,
      currentStreak: streakRes.value,
      createdAt: rt.createdAt,
      updatedAt: rt.updatedAt,
      provenance: {
        sourceCollection: 'recurringTasks',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: rt.updatedAt,
      },
      truncatedFields,
      omittedSensitiveFields,
    };
  });

  const memoriesOut: AssistantMemoryContextItem[] = boundedMemories.selected.map((entry) => {
    const m = entry.item;
    const truncatedFields: string[] = [];
    const omittedSensitiveFields: string[] = [];
    const title = safeTitle(m.title, 'title', truncatedFields, counters);
    const clippedContent = clipText(m.content, ASSISTANT_CONTEXT_BOUNDS.MAX_EXCERPT_CHARS);
    if (clippedContent.truncated) {
      truncatedFields.push('content');
      counters.fieldTruncatedCount += 1;
    }
    const tagRes = sanitizeTags(m.tags, counters);
    if (tagRes.truncated) truncatedFields.push('tags');
    if (tagRes.omittedSensitive) omittedSensitiveFields.push('tags');

    let resolvedEntityRef: MemoryEntityRef | null = null;
    if (m.entityRef !== null && m.entityRef !== undefined) {
      if (isObj(m.entityRef) && typeof m.entityRef.id === 'string' && hasSensitiveCredential(m.entityRef.id)) {
        omittedSensitiveFields.push('entityRef');
        counters.sensitiveFieldsOmittedCount += 1;
      } else {
        const validRef = resolveValidMemoryEntityRef(m.entityRef);
        if (validRef) {
          resolvedEntityRef = validRef;
          addEdge(
            { kind: 'memory', id: entry.id },
            { kind: validRef.kind, id: validRef.id },
            'memory_references_entity',
          );
        } else {
          counters.danglingReferencesIgnoredCount += 1;
        }
      }
    }

    const clippedOrigin = clipText(m.provenance.origin, ASSISTANT_CONTEXT_BOUNDS.MAX_ID_CHARS);
    if (clippedOrigin.truncated) {
      truncatedFields.push('origin');
      counters.fieldTruncatedCount += 1;
    }

    return {
      id: entry.id,
      title,
      contentExcerpt: clippedContent.text,
      category: m.category,
      tags: tagRes.tags,
      entityRef: resolvedEntityRef,
      updatedAt: m.updatedAt,
      provenance: {
        sourceCollection: 'memories',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: m.updatedAt,
        memorySource: {
          kind: m.provenance.kind as MemorySourceKind,
          origin: clippedOrigin.text,
          isExplicitUserStatement: Boolean(m.provenance.isExplicitUserStatement),
          reviewedAt: safeNullableFiniteNumber(m.provenance.reviewedAt),
        },
      },
      truncatedFields,
      omittedSensitiveFields,
    };
  });

  const focusOut: AssistantFocusSessionContextItem[] = boundedFocus.selected.map((entry) => {
    const s = entry.item;
    const omittedSensitiveFields: string[] = [];
    let resolvedTaskId: string | null = null;
    if (s.taskId !== null && s.taskId !== undefined) {
      if (typeof s.taskId === 'string' && hasSensitiveCredential(s.taskId)) {
        omittedSensitiveFields.push('taskId');
        counters.sensitiveFieldsOmittedCount += 1;
      } else if (isSafeIdentifier(s.taskId) && safeTasks.has(s.taskId.trim())) {
        resolvedTaskId = s.taskId.trim();
        addEdge(
          { kind: 'focus_session', id: entry.id },
          { kind: 'task', id: resolvedTaskId },
          'focus_session_for_task',
        );
      } else {
        counters.danglingReferencesIgnoredCount += 1;
      }
    }
    return {
      id: entry.id,
      mode: s.mode as FocusMode,
      durationMs: s.durationMs,
      startedAt: s.startedAt,
      completedAt: s.completedAt,
      taskId: resolvedTaskId,
      provenance: {
        sourceCollection: 'focusSessions',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: s.completedAt,
      },
      omittedSensitiveFields,
    };
  });

  const activityOut: AssistantActivityContextItem[] = selectedActivity.map((entry) => {
    const a = entry.item;
    const truncatedFields: string[] = [];
    const omittedSensitiveFields: string[] = [];
    const verb = safeTitle(a.verb, 'verb', truncatedFields, counters);
    const clippedLabel = clipText(typeof a.label === 'string' ? a.label : '', ASSISTANT_CONTEXT_BOUNDS.MAX_EXCERPT_CHARS);
    if (clippedLabel.truncated) {
      truncatedFields.push('label');
      counters.fieldTruncatedCount += 1;
    }

    let safeRefId: string | null = null;
    let referencedEntityExists = false;
    if (a.refId !== null && a.refId !== undefined) {
      if (typeof a.refId === 'string' && hasSensitiveCredential(a.refId)) {
        omittedSensitiveFields.push('refId');
        counters.sensitiveFieldsOmittedCount += 1;
      } else if (isSafeIdentifier(a.refId)) {
        safeRefId = a.refId.trim();
        if (a.kind === 'task') referencedEntityExists = safeTasks.has(safeRefId);
        else if (a.kind === 'project') referencedEntityExists = safeProjects.has(safeRefId);
        else if (a.kind === 'note') referencedEntityExists = safeNotes.has(safeRefId);
        else if (a.kind === 'goal') referencedEntityExists = safeGoals.has(safeRefId);
        else if (a.kind === 'focus') referencedEntityExists = safeFocusSessions.has(safeRefId);
      } else {
        counters.danglingReferencesIgnoredCount += 1;
      }
    }

    return {
      id: entry.id,
      kind: a.kind as ActivityKind,
      verb,
      labelExcerpt: clippedLabel.text,
      at: a.at,
      refId: safeRefId,
      referencedEntityExists,
      provenance: {
        sourceCollection: 'activity',
        sourceId: entry.id,
        selectionReason: entry.reason,
        score: entry.score,
        updatedAt: a.at,
      },
      truncatedFields,
      omittedSensitiveFields,
    };
  });

  // Explicit allowlisted construction — never spread raw `snap` objects.
  const performanceOut: AssistantPerformanceSnapshotItem[] = selectedSnapshots.map((snap) => ({
    date: snap.date,
    tasksScore: safeNullableFiniteNumber(snap.tasksScore),
    projectsScore: safeNullableFiniteNumber(snap.projectsScore),
    goalsScore: safeNullableFiniteNumber(snap.goalsScore),
    overallScore: safeNullableFiniteNumber(snap.overallScore),
    tasksTotal: safeNonNegativeNumber(snap.tasksTotal),
    tasksDone: safeNonNegativeNumber(snap.tasksDone),
    tasksInProgress: safeNonNegativeNumber(snap.tasksInProgress),
    projectsEligible: safeNonNegativeNumber(snap.projectsEligible),
    projectsDone: safeNonNegativeNumber(snap.projectsDone),
    projectsTotalTasks: safeNonNegativeNumber(snap.projectsTotalTasks),
    projectsDoneTasks: safeNonNegativeNumber(snap.projectsDoneTasks),
    goalsCount: safeNonNegativeNumber(snap.goalsCount),
    goalsCompleted: safeNonNegativeNumber(snap.goalsCompleted),
    goalsAvgProgress: safeNullableFiniteNumber(snap.goalsAvgProgress),
    dimensionsAvailable: safeNonNegativeNumber(snap.dimensionsAvailable),
    provenance: {
      sourceCollection: 'performanceHistory',
      sourceId: snap.date,
      selectionReason: 'intent_slice',
      score: 0,
      updatedAt: null,
    },
  }));

  const bundle: AssistantContextBundle = {
    schemaVersion: 1,
    generatedAt: now,
    today,
    trustPolicy: {
      userContentTrust: 'untrusted_data_only',
      containsSystemInstructions: false,
      profileCheckIsLocalEligibilityOnly: true,
    },
    query: {
      normalizedTokens: queryInfo.normalizedTokens,
      tokenCount: queryInfo.normalizedTokens.length,
      includesPerformanceIntent: queryInfo.includesPerformanceIntent,
      includesRecentActivityIntent: queryInfo.includesRecentActivityIntent,
      includesFocusIntent: queryInfo.includesFocusIntent,
    },
    memoryIncluded,
    tasks: tasksOut,
    projects: projectsOut,
    notes: notesOut,
    goals: goalsOut,
    recurringTasks: recurringOut,
    memories: memoriesOut,
    focusSessions: focusOut,
    activity: activityOut,
    performanceSnapshots: performanceOut,
    relationships: [],
    truncation: {
      fieldTruncatedCount: counters.fieldTruncatedCount,
      collectionCapDroppedCount: counters.collectionCapDroppedCount,
      byteBudgetDroppedCount: 0,
      byteBudgetExceeded: false,
      sensitiveRecordsOmittedCount: counters.sensitiveRecordsOmittedCount,
      sensitiveFieldsOmittedCount: counters.sensitiveFieldsOmittedCount,
      danglingReferencesIgnoredCount: counters.danglingReferencesIgnoredCount,
      queryTokensTruncated: queryInfo.queryTokensTruncated,
      explicitSelectionsTruncated: explicitSelection.truncated,
      anyTruncatedOrOmitted: false,
    },
    serializedByteLengthUtf8: 0,
  };

  bundle.relationships = pruneRelationshipsToSurviving(candidateEdges, bundle);

  // 12. Enforce global 24 KiB UTF-8 byte budget using TextEncoder
  enforceGlobalUtf8ByteBudget(bundle, candidateEdges);

  return bundle;
}
