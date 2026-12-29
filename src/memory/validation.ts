// ─────────────────────────────────────────────────────────────
// ORBIT Persistent Memory — validation, bounds, secret guards
// Separated from UI components so schema and service share one
// authoritative validation policy.
// ─────────────────────────────────────────────────────────────

import {
  BUILT_IN_MEMORY_CATEGORIES,
  MEMORY_ENTITY_KINDS,
  type AppData,
  type MemoryCategory,
  type MemoryEntityRef,
  type MemoryTombstone,
} from '../data/types';

export const MAX_MEMORIES = 500;
export const MAX_MEMORY_TOMBSTONES = 2000;
export const MAX_MEMORY_TITLE_LENGTH = 200;
export const MAX_MEMORY_CONTENT_LENGTH = 4000;
export const MAX_MEMORY_CATEGORY_LENGTH = 64;
export const MAX_MEMORY_TAGS = 20;
export const MAX_MEMORY_TAG_LENGTH = 40;
export const MAX_MEMORY_ORIGIN_LENGTH = 120;
export const MAX_MEMORY_ID_LENGTH = 120;

export const CUSTOM_CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type MemoryErrorCode =
  | 'MEMORY_DISABLED'
  | 'MEMORY_LIMIT_REACHED'
  | 'MEMORY_NOT_FOUND'
  | 'MEMORY_INVALID_STATE'
  | 'MEMORY_VALIDATION_FAILED'
  | 'MEMORY_SECRET_REJECTED';

export class MemoryServiceError extends Error {
  readonly code: MemoryErrorCode;
  readonly issues: string[];

  constructor(code: MemoryErrorCode, message: string, issues: string[] = [message]) {
    super(message);
    this.name = 'MemoryServiceError';
    this.code = code;
    this.issues = issues;
  }
}

const BUILT_IN_SET = new Set<string>(BUILT_IN_MEMORY_CATEGORIES);
const ENTITY_KIND_SET = new Set<string>(MEMORY_ENTITY_KINDS);

/**
 * Conservative secret/credential patterns that must never be persisted inside
 * ORBIT memories. Error messages never echo the matched value.
 */
const FORBIDDEN_SECRET_PATTERNS: readonly RegExp[] = [
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bnvapi-[0-9A-Za-z_-]{16,}\b/,
  /\bsk-(?:ant-|proj-|live-|test-)?[0-9A-Za-z_-]{16,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,}\b/,
  /\bgithub_pat_[0-9A-Za-z_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/,
  /\bAuthorization\s*:\s*Bearer\s+\S{12,}/i,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/,
  /\bx-goog-api-key\s*[:=]\s*\S{10,}/i,
  /\b(?:api[_-]?key|access[_-]?token|secret[_-]?key|client[_-]?secret|private[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9._~+/=-]{12,}/i,
];

export const SECRET_REJECTION_MESSAGE = 'Memory cannot store API keys, tokens, or credentials.';

export function containsForbiddenSecret(value: string): boolean {
  if (!value) return false;
  for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
    if (pattern.test(value)) return true;
  }
  return false;
}

export function assertNoSecretsInMemoryFields(fields: {
  title?: string;
  content?: string;
  category?: string;
  origin?: string;
  tags?: readonly string[];
}): void {
  const candidates: string[] = [];
  if (fields.title) candidates.push(fields.title);
  if (fields.content) candidates.push(fields.content);
  if (fields.category) candidates.push(fields.category);
  if (fields.origin) candidates.push(fields.origin);
  if (fields.tags) {
    for (const tag of fields.tags) candidates.push(tag);
  }
  for (const candidate of candidates) {
    if (containsForbiddenSecret(candidate)) {
      throw new MemoryServiceError('MEMORY_SECRET_REJECTED', SECRET_REJECTION_MESSAGE);
    }
  }
}

export function isValidMemoryCategory(value: unknown): value is MemoryCategory {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_MEMORY_CATEGORY_LENGTH) return false;
  return BUILT_IN_SET.has(trimmed) || CUSTOM_CATEGORY_PATTERN.test(trimmed);
}

export function normalizeMemoryTags(rawTags: readonly string[] | undefined): string[] {
  if (!rawTags) return [];
  if (!Array.isArray(rawTags)) {
    throw new MemoryServiceError('MEMORY_VALIDATION_FAILED', 'Memory tags must be a list of strings.');
  }
  const normalized: string[] = [];
  const seenLower = new Set<string>();

  for (const item of rawTags) {
    if (typeof item !== 'string') {
      throw new MemoryServiceError('MEMORY_VALIDATION_FAILED', 'Each memory tag must be text.');
    }
    const clean = item.trim();
    if (!clean) continue;
    if (clean.length > MAX_MEMORY_TAG_LENGTH) {
      throw new MemoryServiceError(
        'MEMORY_VALIDATION_FAILED',
        `Each tag must be at most ${MAX_MEMORY_TAG_LENGTH} characters.`,
      );
    }
    if (containsForbiddenSecret(clean)) {
      throw new MemoryServiceError('MEMORY_SECRET_REJECTED', SECRET_REJECTION_MESSAGE);
    }
    const key = clean.toLowerCase();
    if (seenLower.has(key)) continue;
    seenLower.add(key);
    normalized.push(clean);
    if (normalized.length > MAX_MEMORY_TAGS) {
      throw new MemoryServiceError(
        'MEMORY_VALIDATION_FAILED',
        `A memory can have at most ${MAX_MEMORY_TAGS} tags.`,
      );
    }
  }

  return normalized;
}

export type EntityLookupCollections = Pick<
  AppData,
  'tasks' | 'projects' | 'notes' | 'goals' | 'recurringTasks'
>;

export function entityRefExistsInData(ref: MemoryEntityRef, data: EntityLookupCollections): boolean {
  switch (ref.kind) {
    case 'task':
      return data.tasks.some((t) => t.id === ref.id);
    case 'project':
      return data.projects.some((p) => p.id === ref.id);
    case 'note':
      return data.notes.some((n) => n.id === ref.id);
    case 'goal':
      return data.goals.some((g) => g.id === ref.id);
    case 'recurring_task':
      return data.recurringTasks.some((rt) => rt.id === ref.id);
    default:
      return false;
  }
}

export function validateMemoryEntityRef(
  ref: MemoryEntityRef | null | undefined,
  data?: EntityLookupCollections,
): MemoryEntityRef | null {
  if (ref === null || ref === undefined) return null;
  if (typeof ref !== 'object' || Array.isArray(ref)) {
    throw new MemoryServiceError('MEMORY_VALIDATION_FAILED', 'Memory entity reference must be an object or null.');
  }
  if (!ENTITY_KIND_SET.has(ref.kind)) {
    throw new MemoryServiceError('MEMORY_VALIDATION_FAILED', 'Unsupported entity reference kind.');
  }
  if (typeof ref.id !== 'string' || !ref.id.trim() || ref.id.trim().length > MAX_MEMORY_ID_LENGTH) {
    throw new MemoryServiceError('MEMORY_VALIDATION_FAILED', 'Entity reference ID must be a non-empty string.');
  }
  const normalized: MemoryEntityRef = { kind: ref.kind, id: ref.id.trim() };
  if (data && !entityRefExistsInData(normalized, data)) {
    throw new MemoryServiceError(
      'MEMORY_VALIDATION_FAILED',
      `Referenced ${normalized.kind} does not exist.`,
    );
  }
  return normalized;
}

export interface MemoryDraftInput {
  title: string;
  content: string;
  category: MemoryCategory;
  tags?: readonly string[];
  entityRef?: MemoryEntityRef | null;
  origin?: string;
}

export interface ValidatedMemoryDraft {
  title: string;
  content: string;
  category: MemoryCategory;
  tags: string[];
  entityRef: MemoryEntityRef | null;
  origin: string;
}

export function validateMemoryDraft(
  input: MemoryDraftInput,
  options: { defaultOrigin: string; data?: EntityLookupCollections },
): ValidatedMemoryDraft {
  const issues: string[] = [];

  if (typeof input.title !== 'string') {
    issues.push('Title must be text.');
  }
  if (typeof input.content !== 'string') {
    issues.push('Content must be text.');
  }
  if (issues.length > 0) {
    throw new MemoryServiceError('MEMORY_VALIDATION_FAILED', issues[0], issues);
  }

  const title = input.title.trim();
  const content = input.content.trim();
  const category = typeof input.category === 'string' ? input.category.trim() : '';
  const origin = (typeof input.origin === 'string' && input.origin.trim())
    ? input.origin.trim()
    : options.defaultOrigin;

  if (!title) {
    issues.push('Title is required.');
  } else if (title.length > MAX_MEMORY_TITLE_LENGTH) {
    issues.push(`Title must be at most ${MAX_MEMORY_TITLE_LENGTH} characters.`);
  }

  if (!content) {
    issues.push('Content is required.');
  } else if (content.length > MAX_MEMORY_CONTENT_LENGTH) {
    issues.push(`Content must be at most ${MAX_MEMORY_CONTENT_LENGTH} characters.`);
  }

  if (!isValidMemoryCategory(category)) {
    issues.push('Category must be a built-in category or a valid lowercase slug.');
  }

  if (!origin || origin.length > MAX_MEMORY_ORIGIN_LENGTH) {
    issues.push(`Provenance origin must be 1-${MAX_MEMORY_ORIGIN_LENGTH} characters.`);
  }

  if (issues.length > 0) {
    throw new MemoryServiceError('MEMORY_VALIDATION_FAILED', issues[0], issues);
  }

  const tags = normalizeMemoryTags(input.tags);
  const entityRef = validateMemoryEntityRef(input.entityRef, options.data);

  assertNoSecretsInMemoryFields({ title, content, category, origin, tags });

  return {
    title,
    content,
    category,
    tags,
    entityRef,
    origin,
  };
}

/**
 * Deduplicate tombstones by ID keeping the newest deletedAt, sort descending,
 * and bound length to MAX_MEMORY_TOMBSTONES. Always returns strictly content-free
 * `{ id, deletedAt }` records.
 */
export function boundTombstones(tombstones: readonly MemoryTombstone[]): MemoryTombstone[] {
  const map = new Map<string, number>();
  for (const tb of tombstones) {
    if (!tb || typeof tb.id !== 'string' || !tb.id) continue;
    if (typeof tb.deletedAt !== 'number' || !Number.isFinite(tb.deletedAt) || tb.deletedAt < 0) continue;
    const prev = map.get(tb.id);
    if (prev === undefined || tb.deletedAt > prev) {
      map.set(tb.id, tb.deletedAt);
    }
  }
  return [...map.entries()]
    .map(([id, deletedAt]): MemoryTombstone => ({ id, deletedAt }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, MAX_MEMORY_TOMBSTONES);
}
