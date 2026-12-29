// ─────────────────────────────────────────────────────────────
// ORBIT Persistent Memory — dedicated memory service
// Single controlled interface for memory lifecycle, consent,
// retrieval, lightweight local search, and anti-resurrection
// tombstones. Pure & deterministic; no external I/O.
// ─────────────────────────────────────────────────────────────

import { assertProfileCapability, hasProfileCapability } from '../intelligence/capabilities';
import { uid } from '../lib/id';
import type {
  AppData,
  Memory,
  MemoryCategory,
  MemoryEntityRef,
  MemorySource,
  MemorySourceKind,
  MemoryStatus,
  MemoryTombstone,
} from '../data/types';
import {
  MAX_MEMORIES,
  MemoryServiceError,
  boundTombstones,
  validateMemoryDraft,
} from './validation';

export interface ManualMemoryInput {
  title: string;
  content: string;
  category: MemoryCategory;
  tags?: readonly string[];
  entityRef?: MemoryEntityRef | null;
  origin?: string;
}

export interface SuggestedMemoryInput {
  title: string;
  content: string;
  category: MemoryCategory;
  tags?: readonly string[];
  entityRef?: MemoryEntityRef | null;
  origin?: string;
}

export interface MemoryEditableFields {
  title: string;
  content: string;
  category: MemoryCategory;
  tags: readonly string[];
  entityRef: MemoryEntityRef | null;
}

export interface MemoryMutationResult {
  memory: Memory;
  memories: Memory[];
  memoryTombstones: MemoryTombstone[];
}

export interface MemoryDeleteResult {
  removedId: string;
  memories: Memory[];
  memoryTombstones: MemoryTombstone[];
}

export interface MemoryClearResult {
  removedCount: number;
  memories: Memory[];
  memoryTombstones: MemoryTombstone[];
}

export interface MemoryStats {
  enabled: boolean;
  profileAllowed: boolean;
  active: number;
  pendingReview: number;
  archived: number;
  totalStored: number;
  tombstones: number;
}

export interface MemorySearchOptions {
  query?: string;
  /**
   * 'assistant_retrieval' (default): returns [] when disabled or outside Advanced profile,
   * and strictly returns only status === 'active'.
   * 'management': requires Advanced profile, allows inspecting/searching stored memories
   * across statuses even when memoryEnabled is false.
   */
  mode?: 'assistant_retrieval' | 'management';
  status?: 'all' | MemoryStatus;
  category?: 'all' | MemoryCategory;
  sourceKind?: 'all' | MemorySourceKind;
  entityRef?: MemoryEntityRef | null;
  limit?: number;
}

export interface AssistantMemoryEntry {
  id: string;
  title: string;
  content: string;
  category: MemoryCategory;
  tags: string[];
  provenance: {
    kind: MemorySourceKind;
    origin: string;
    isExplicitUserStatement: boolean;
    reviewedAt: number | null;
  };
  entityRef: MemoryEntityRef | null;
  updatedAt: number;
}

function assertMemoryWriteAllowed(data: AppData): void {
  assertProfileCapability(data.settings.profile, 'persistentMemory');
  if (!data.settings.memoryEnabled) {
    throw new MemoryServiceError(
      'MEMORY_DISABLED',
      'Persistent memory is currently disabled in Settings.',
    );
  }
}

function assertMemoryManagementAllowed(data: AppData): void {
  assertProfileCapability(data.settings.profile, 'persistentMemory');
}

function findMemoryOrThrow(data: AppData, id: string): Memory {
  const found = (data.memories ?? []).find((m) => m.id === id);
  if (!found) {
    throw new MemoryServiceError('MEMORY_NOT_FOUND', `Memory "${id}" was not found.`);
  }
  return found;
}

function upsertMemory(list: readonly Memory[], item: Memory): Memory[] {
  const index = list.findIndex((m) => m.id === item.id);
  if (index === -1) return [...list, item];
  const next = list.slice();
  next[index] = item;
  return next;
}

/** Single-pass O(N) summary of memory system status and counts. */
export function getMemoryStats(data: AppData): MemoryStats {
  let active = 0;
  let pendingReview = 0;
  let archived = 0;
  const list = data.memories ?? [];
  for (const m of list) {
    if (m.status === 'active') active++;
    else if (m.status === 'pending_review') pendingReview++;
    else if (m.status === 'archived') archived++;
  }
  return {
    enabled: data.settings.memoryEnabled,
    profileAllowed: hasProfileCapability(data.settings.profile, 'persistentMemory'),
    active,
    pendingReview,
    archived,
    totalStored: list.length,
    tombstones: (data.memoryTombstones ?? []).length,
  };
}

/**
 * Create a manual user-authored memory.
 * Saved immediately as 'active' because the user explicitly authored it.
 */
export function createManualMemory(
  data: AppData,
  input: ManualMemoryInput,
  now = Date.now(),
): MemoryMutationResult {
  assertMemoryWriteAllowed(data);
  const current = data.memories ?? [];
  if (current.length >= MAX_MEMORIES) {
    throw new MemoryServiceError(
      'MEMORY_LIMIT_REACHED',
      `Memory limit reached (${MAX_MEMORIES}). Archive or delete older memories first.`,
    );
  }

  const draft = validateMemoryDraft(input, { defaultOrigin: 'settings', data });
  const source: MemorySource = { kind: 'user_manual', origin: draft.origin };
  const memory: Memory = {
    id: uid('m_'),
    title: draft.title,
    content: draft.content,
    category: draft.category,
    tags: draft.tags,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: null,
    source,
    entityRef: draft.entityRef,
    status: 'active',
    reviewedAt: now,
  };

  const tombstones = (data.memoryTombstones ?? []).filter((t) => t.id !== memory.id);
  return {
    memory,
    memories: [...current, memory],
    memoryTombstones: tombstones,
  };
}

/**
 * Propose an AI-generated memory suggestion.
 * Consent invariant: ALWAYS created with status === 'pending_review' and
 * reviewedAt === null. Never silently becomes 'active'.
 */
export function proposeMemorySuggestion(
  data: AppData,
  input: SuggestedMemoryInput,
  now = Date.now(),
): MemoryMutationResult {
  assertMemoryWriteAllowed(data);
  const current = data.memories ?? [];
  if (current.length >= MAX_MEMORIES) {
    throw new MemoryServiceError(
      'MEMORY_LIMIT_REACHED',
      `Memory limit reached (${MAX_MEMORIES}).`,
    );
  }

  const draft = validateMemoryDraft(input, { defaultOrigin: 'assistant', data });
  const source: MemorySource = { kind: 'assistant_suggestion', origin: draft.origin };
  const memory: Memory = {
    id: uid('m_'),
    title: draft.title,
    content: draft.content,
    category: draft.category,
    tags: draft.tags,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: null,
    source,
    entityRef: draft.entityRef,
    status: 'pending_review',
    reviewedAt: null,
  };

  const tombstones = (data.memoryTombstones ?? []).filter((t) => t.id !== memory.id);
  return {
    memory,
    memories: [...current, memory],
    memoryTombstones: tombstones,
  };
}

/** Approve a pending memory suggestion, optionally refining its editable fields first. */
export function approveMemorySuggestion(
  data: AppData,
  id: string,
  patch?: Partial<MemoryEditableFields>,
  now = Date.now(),
): MemoryMutationResult {
  assertMemoryManagementAllowed(data);
  const existing = findMemoryOrThrow(data, id);
  if (existing.source.kind !== 'assistant_suggestion') {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      `Only assistant suggestions can be approved (current source: "${existing.source.kind}").`,
    );
  }
  if (existing.status !== 'pending_review') {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      `Only pending memories can be approved (current status: "${existing.status}").`,
    );
  }

  const draft = validateMemoryDraft(
    {
      title: patch?.title ?? existing.title,
      content: patch?.content ?? existing.content,
      category: patch?.category ?? existing.category,
      tags: patch?.tags ?? existing.tags,
      entityRef: patch?.entityRef !== undefined ? patch.entityRef : existing.entityRef,
      origin: existing.source.origin,
    },
    { defaultOrigin: existing.source.origin, data },
  );

  const updatedAt = Math.max(now, existing.updatedAt + 1);
  const memory: Memory = {
    ...existing,
    title: draft.title,
    content: draft.content,
    category: draft.category,
    tags: draft.tags,
    entityRef: draft.entityRef,
    status: 'active',
    reviewedAt: now,
    updatedAt,
  };

  return {
    memory,
    memories: upsertMemory(data.memories ?? [], memory),
    memoryTombstones: data.memoryTombstones ?? [],
  };
}

/** Reject a pending memory suggestion, removing it and recording a content-free tombstone. */
export function rejectMemorySuggestion(
  data: AppData,
  id: string,
  now = Date.now(),
): MemoryDeleteResult {
  assertMemoryManagementAllowed(data);
  const existing = findMemoryOrThrow(data, id);
  if (existing.source.kind !== 'assistant_suggestion') {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      `Only assistant suggestions can be rejected (current source: "${existing.source.kind}").`,
    );
  }
  if (existing.status !== 'pending_review') {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      `Only pending memories can be rejected (current status: "${existing.status}").`,
    );
  }

  const deletedAt = Math.max(now, existing.updatedAt + 1);
  const tombstone: MemoryTombstone = { id: existing.id, deletedAt };
  return {
    removedId: existing.id,
    memories: (data.memories ?? []).filter((m) => m.id !== existing.id),
    memoryTombstones: boundTombstones([...(data.memoryTombstones ?? []), tombstone]),
  };
}

/** Edit an existing memory while preserving immutable provenance and lifecycle timestamps. */
export function updateMemory(
  data: AppData,
  id: string,
  patch: Partial<MemoryEditableFields>,
  now = Date.now(),
): MemoryMutationResult {
  assertMemoryManagementAllowed(data);
  const existing = findMemoryOrThrow(data, id);

  const draft = validateMemoryDraft(
    {
      title: patch.title ?? existing.title,
      content: patch.content ?? existing.content,
      category: patch.category ?? existing.category,
      tags: patch.tags ?? existing.tags,
      entityRef: patch.entityRef !== undefined ? patch.entityRef : existing.entityRef,
      origin: existing.source.origin,
    },
    { defaultOrigin: existing.source.origin, data },
  );

  const memory: Memory = {
    ...existing,
    title: draft.title,
    content: draft.content,
    category: draft.category,
    tags: draft.tags,
    entityRef: draft.entityRef,
    updatedAt: Math.max(now, existing.updatedAt + 1),
  };

  return {
    memory,
    memories: upsertMemory(data.memories ?? [], memory),
    memoryTombstones: data.memoryTombstones ?? [],
  };
}

/** Archive an eligible active memory so it is preserved locally but excluded from assistant retrieval. */
export function archiveMemory(
  data: AppData,
  id: string,
  now = Date.now(),
): MemoryMutationResult {
  assertMemoryManagementAllowed(data);
  const existing = findMemoryOrThrow(data, id);
  if (existing.status !== 'active') {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      `Only active memories can be archived (current status: "${existing.status}").`,
    );
  }
  if (
    existing.source.kind === 'assistant_suggestion' &&
    (typeof existing.reviewedAt !== 'number' || !Number.isFinite(existing.reviewedAt) || existing.reviewedAt < 0)
  ) {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      'An unreviewed assistant suggestion cannot be archived.',
    );
  }
  const memory: Memory = {
    ...existing,
    status: 'archived',
    updatedAt: Math.max(now, existing.updatedAt + 1),
  };
  return {
    memory,
    memories: upsertMemory(data.memories ?? [], memory),
    memoryTombstones: data.memoryTombstones ?? [],
  };
}

/** Restore an archived memory back to 'active'. Never promotes an unreviewed assistant suggestion. */
export function restoreMemory(
  data: AppData,
  id: string,
  now = Date.now(),
): MemoryMutationResult {
  assertMemoryManagementAllowed(data);
  const existing = findMemoryOrThrow(data, id);
  if (existing.status !== 'archived') {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      `Only archived memories can be restored (current status: "${existing.status}").`,
    );
  }
  if (
    existing.source.kind === 'assistant_suggestion' &&
    (typeof existing.reviewedAt !== 'number' || !Number.isFinite(existing.reviewedAt) || existing.reviewedAt < 0)
  ) {
    throw new MemoryServiceError(
      'MEMORY_INVALID_STATE',
      'An unreviewed assistant suggestion cannot be restored to active without explicit approval.',
    );
  }
  const memory: Memory = {
    ...existing,
    status: 'active',
    reviewedAt:
      existing.source.kind === 'assistant_suggestion'
        ? existing.reviewedAt
        : (existing.reviewedAt ?? now),
    updatedAt: Math.max(now, existing.updatedAt + 1),
  };
  return {
    memory,
    memories: upsertMemory(data.memories ?? [], memory),
    memoryTombstones: data.memoryTombstones ?? [],
  };
}

/**
 * Permanently delete an individual memory.
 * Records a strictly content-free `{ id, deletedAt }` tombstone so older
 * backup merges cannot resurrect the forgotten memory.
 */
export function deleteMemory(
  data: AppData,
  id: string,
  now = Date.now(),
): MemoryDeleteResult {
  assertMemoryManagementAllowed(data);
  const existing = findMemoryOrThrow(data, id);
  const deletedAt = Math.max(now, existing.updatedAt + 1);
  const tombstone: MemoryTombstone = { id: existing.id, deletedAt };
  return {
    removedId: existing.id,
    memories: (data.memories ?? []).filter((m) => m.id !== existing.id),
    memoryTombstones: boundTombstones([...(data.memoryTombstones ?? []), tombstone]),
  };
}

/**
 * Clear all stored memories (active, pending_review, archived).
 * Emits content-free tombstones for every removed ID to prevent resurrection
 * on subsequent merges with older exports.
 */
export function clearAllMemories(
  data: AppData,
  now = Date.now(),
): MemoryClearResult {
  assertMemoryManagementAllowed(data);
  const existing = data.memories ?? [];
  const newTombstones: MemoryTombstone[] = existing.map((m) => ({
    id: m.id,
    deletedAt: Math.max(now, m.updatedAt + 1),
  }));
  return {
    removedCount: existing.length,
    memories: [],
    memoryTombstones: boundTombstones([...(data.memoryTombstones ?? []), ...newTombstones]),
  };
}

/** Retrieve a single memory by ID. In retrieval mode, returns null if disabled or non-active. */
export function getMemoryById(
  data: AppData,
  id: string,
  options: { forRetrieval?: boolean } = {},
): Memory | null {
  if (options.forRetrieval) {
    if (!hasProfileCapability(data.settings.profile, 'persistentMemory')) return null;
    if (!data.settings.memoryEnabled) return null;
    const found = (data.memories ?? []).find((m) => m.id === id);
    return found && found.status === 'active' ? found : null;
  }
  assertMemoryManagementAllowed(data);
  return (data.memories ?? []).find((m) => m.id === id) ?? null;
}

/**
 * Record read access timestamp on an active memory without modifying `updatedAt`
 * (so reading a memory never alters merge conflict precedence).
 */
export function touchMemoryAccess(
  data: AppData,
  id: string,
  now = Date.now(),
): { memories: Memory[]; memoryTombstones: MemoryTombstone[] } {
  assertMemoryManagementAllowed(data);
  const existing = (data.memories ?? []).find((m) => m.id === id);
  if (!existing || existing.status !== 'active') {
    return {
      memories: data.memories ?? [],
      memoryTombstones: data.memoryTombstones ?? [],
    };
  }
  const updated: Memory = { ...existing, lastAccessedAt: now };
  return {
    memories: upsertMemory(data.memories ?? [], updated),
    memoryTombstones: data.memoryTombstones ?? [],
  };
}

/** List all active memories eligible for assistant use (sorted newest first). */
export function listActiveMemories(data: AppData): Memory[] {
  if (!hasProfileCapability(data.settings.profile, 'persistentMemory')) return [];
  if (!data.settings.memoryEnabled) return [];
  return (data.memories ?? [])
    .filter((m) => m.status === 'active')
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

function tokenizeQuery(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .slice(0, 16);
}

function scoreMemoryMatch(memory: Memory, tokens: readonly string[]): number {
  if (tokens.length === 0) return 1;
  const titleLower = memory.title.toLowerCase();
  const contentLower = memory.content.toLowerCase();
  const categoryLower = memory.category.toLowerCase();
  const tagsLower = memory.tags.map((t) => t.toLowerCase());

  let score = 0;
  for (const token of tokens) {
    let tokenScore = 0;
    if (titleLower === token) tokenScore += 8;
    else if (titleLower.includes(token)) tokenScore += 4;

    if (tagsLower.some((t) => t === token)) tokenScore += 5;
    else if (tagsLower.some((t) => t.includes(token))) tokenScore += 3;

    if (categoryLower.includes(token)) tokenScore += 2;
    if (contentLower.includes(token)) tokenScore += 1;

    if (tokenScore === 0) return 0; // require every query token to match somewhere
    score += tokenScore;
  }
  return score;
}

/**
 * Lightweight local O(N) text search across memories (no embeddings or vector index).
 */
export function searchMemories(data: AppData, options: MemorySearchOptions = {}): Memory[] {
  const mode = options.mode ?? 'assistant_retrieval';

  if (mode === 'assistant_retrieval') {
    if (!hasProfileCapability(data.settings.profile, 'persistentMemory')) return [];
    if (!data.settings.memoryEnabled) return [];
  } else {
    assertMemoryManagementAllowed(data);
  }

  const tokens = tokenizeQuery(options.query);
  const statusFilter = mode === 'assistant_retrieval' ? 'active' : (options.status ?? 'all');
  const categoryFilter = options.category ?? 'all';
  const sourceKindFilter = options.sourceKind ?? 'all';
  const entityRefFilter = options.entityRef ?? null;

  const scored: Array<{ memory: Memory; score: number }> = [];

  for (const m of data.memories ?? []) {
    if (statusFilter !== 'all' && m.status !== statusFilter) continue;
    if (categoryFilter !== 'all' && m.category !== categoryFilter) continue;
    if (sourceKindFilter !== 'all' && m.source.kind !== sourceKindFilter) continue;
    if (
      entityRefFilter &&
      (!m.entityRef || m.entityRef.kind !== entityRefFilter.kind || m.entityRef.id !== entityRefFilter.id)
    ) {
      continue;
    }

    const score = scoreMemoryMatch(m, tokens);
    if (score > 0) {
      scored.push({ memory: m, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.memory.updatedAt - a.memory.updatedAt;
  });

  const results = scored.map((entry) => entry.memory);
  if (typeof options.limit === 'number' && options.limit >= 0) {
    return results.slice(0, options.limit);
  }
  return results;
}

/**
 * Future-ready retrieval contract for ANTIGRAVITY-06 (Context Builder),
 * ANTIGRAVITY-07 (Model Orchestration), and ANTIGRAVITY-08 (Assistant UI).
 * Strictly returns approved ('active') memories with explicit provenance,
 * respects Advanced profile and memoryEnabled, and performs zero network I/O.
 */
export function retrieveMemoriesForContext(
  data: AppData,
  query: {
    text?: string;
    category?: MemoryCategory;
    entityRef?: MemoryEntityRef;
    limit?: number;
  } = {},
): AssistantMemoryEntry[] {
  const matches = searchMemories(data, {
    mode: 'assistant_retrieval',
    query: query.text,
    category: query.category ?? 'all',
    entityRef: query.entityRef ?? null,
    limit: query.limit,
  });

  return matches.map((m) => ({
    id: m.id,
    title: m.title,
    content: m.content,
    category: m.category,
    tags: [...m.tags],
    provenance: {
      kind: m.source.kind,
      origin: m.source.origin,
      isExplicitUserStatement: m.source.kind === 'user_manual',
      reviewedAt: m.reviewedAt,
    },
    entityRef: m.entityRef ? { ...m.entityRef } : null,
    updatedAt: m.updatedAt,
  }));
}
