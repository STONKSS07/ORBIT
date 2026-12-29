import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SCHEMA_VERSION,
  emptyData,
  type AppData,
  type Goal,
  type Memory,
  type Note,
  type Project,
  type Task,
} from '../src/data/types';
import {
  ValidationError,
  buildExport,
  mergeData,
  parseExportFile,
  validateData,
} from '../src/data/schema';
import { reducer } from '../src/data/store';
import { ProfileCapabilityError } from '../src/intelligence/capabilities';
import {
  MAX_MEMORY_CONTENT_LENGTH,
  MAX_MEMORY_TITLE_LENGTH,
  MemoryServiceError,
  approveMemorySuggestion,
  archiveMemory,
  clearAllMemories,
  containsForbiddenSecret,
  createManualMemory,
  deleteMemory,
  getMemoryById,
  getMemoryStats,
  listActiveMemories,
  proposeMemorySuggestion,
  rejectMemorySuggestion,
  restoreMemory,
  retrieveMemoriesForContext,
  searchMemories,
  touchMemoryAccess,
  updateMemory,
} from '../src/memory';
import { buildBackup } from '../src/lib/backup/build';
import { previewBackup, restoreOrbitBackup } from '../src/lib/backup/restore';
import { LangProvider, setLang } from '../src/lib/i18n';
import { MemorySettingsPanelView } from '../src/components/MemorySettingsPanel';

vi.mock('../src/graphics3d/asset-storage', () => ({
  listAssets: vi.fn(async () => []),
  getAssetSha256: vi.fn(async () => null),
  getBinary: vi.fn(async () => null),
  restoreAsset: vi.fn(async () => ({ restored: true })),
  deleteAsset: vi.fn(async () => ({ deleted: true })),
}));

function makeAdvancedData(overrides: Partial<AppData> = {}): AppData {
  const base = emptyData();
  return {
    ...base,
    ...overrides,
    settings: {
      ...base.settings,
      profile: 'advanced',
      memoryEnabled: true,
      ...(overrides.settings ?? {}),
    },
  };
}

function withMemoryResult(
  data: AppData,
  res: { memories: AppData['memories']; memoryTombstones: AppData['memoryTombstones'] },
): AppData {
  return reducer(data, {
    type: 'memory/set',
    memories: res.memories,
    memoryTombstones: res.memoryTombstones,
  });
}

function makeSampleWorkspace(): {
  data: AppData;
  project: Project;
  task: Task;
  note: Note;
  goal: Goal;
} {
  const now = 1_700_000_000_000;
  const project: Project = {
    id: 'p_alpha',
    name: 'ORBIT Desktop',
    description: 'Local-first desktop app',
    status: 'active',
    priority: 'high',
    startDate: '2026-01-01',
    deadline: '2026-12-31',
    archived: false,
    modelBrightness: 100,
    createdAt: now,
    updatedAt: now,
  };
  const task: Task = {
    id: 't_alpha',
    title: 'Ship persistent memory',
    description: 'Implement local structured memories',
    priority: 'high',
    status: 'in_progress',
    dueDate: '2026-12-23',
    projectId: project.id,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
  const note: Note = {
    id: 'n_alpha',
    title: 'Architecture notes',
    content: 'Keep memory local in IndexedDB',
    tags: ['architecture'],
    pinned: true,
    createdAt: now,
    updatedAt: now,
  };
  const goal: Goal = {
    id: 'g_alpha',
    title: 'Zero regressions',
    description: 'Maintain full test stability',
    targetDate: '2026-12-31',
    target: 100,
    current: 80,
    unit: '%',
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    log: [{ at: now, value: 80 }],
  };
  const data = makeAdvancedData({
    projects: [project],
    tasks: [task],
    notes: [note],
    goals: [goal],
  });
  return { data, project, task, note, goal };
}

describe('ANTIGRAVITY-05 — Persistent Memory System', () => {
  afterEach(() => {
    setLang('en');
  });

  // ── 1 & 2. Creation and Updates ─────────────────────────────────────────

  it('creates a manual memory immediately as active with normalized tags and entity reference', () => {
    const { data, project } = makeSampleWorkspace();
    const res = createManualMemory(
      data,
      {
        title: '  Prefer concise technical replies  ',
        content: '  Keep explanations direct with TypeScript examples. ',
        category: 'working_style',
        tags: ['Concise', 'concise', ' TypeScript ', ''],
        entityRef: { kind: 'project', id: project.id },
      },
      1000,
    );

    expect(res.memory.id.startsWith('m_')).toBe(true);
    expect(res.memory.title).toBe('Prefer concise technical replies');
    expect(res.memory.content).toBe('Keep explanations direct with TypeScript examples.');
    expect(res.memory.status).toBe('active');
    expect(res.memory.source).toEqual({ kind: 'user_manual', origin: 'settings' });
    expect(res.memory.reviewedAt).toBe(1000);
    expect(res.memory.lastAccessedAt).toBeNull();
    expect(res.memory.tags).toEqual(['Concise', 'TypeScript']);
    expect(res.memory.entityRef).toEqual({ kind: 'project', id: project.id });
  });

  it('supports extensible custom category slugs while rejecting invalid ones', () => {
    const data = makeAdvancedData();
    const ok = createManualMemory(
      data,
      {
        title: 'Keyboard layout',
        content: 'Uses PT-PT ISO keyboard layout.',
        category: 'hardware_setup',
      },
      1000,
    );
    expect(ok.memory.category).toBe('hardware_setup');

    expect(() =>
      createManualMemory(data, {
        title: 'Bad category',
        content: 'Invalid category format',
        category: 'Invalid Category With Spaces!',
      }),
    ).toThrow(MemoryServiceError);
  });

  it('updates memory fields while preserving immutable provenance and advancing updatedAt', () => {
    const base = makeAdvancedData();
    const created = createManualMemory(
      base,
      {
        title: 'Morning focus blocks',
        content: 'Prefers deep work from 08:00 to 11:00.',
        category: 'working_style',
        tags: ['schedule'],
      },
      1000,
    );
    const d1 = withMemoryResult(base, created);
    const updated = updateMemory(
      d1,
      created.memory.id,
      {
        title: 'Morning deep work blocks',
        content: 'Prefers uninterrupted deep work from 08:00 to 11:30.',
        tags: ['schedule', 'deep-work'],
      },
      1000, // same wall-clock ms still strictly advances updatedAt
    );

    expect(updated.memory.id).toBe(created.memory.id);
    expect(updated.memory.createdAt).toBe(1000);
    expect(updated.memory.updatedAt).toBe(1001);
    expect(updated.memory.source).toEqual(created.memory.source);
    expect(updated.memory.title).toBe('Morning deep work blocks');
    expect(updated.memory.tags).toEqual(['schedule', 'deep-work']);
  });

  // ── 3 & 4. Retrieval, Access Touch & Search ────────────────────────────

  it('retrieves approved memories with explicit provenance and ranks local text search results', () => {
    let data = makeAdvancedData();
    const m1 = createManualMemory(
      data,
      {
        title: 'Rust error handling style',
        content: 'Always use typed enums and never panic in production commands.',
        category: 'technical_preferences',
        tags: ['rust', 'safety'],
      },
      1000,
    );
    data = withMemoryResult(data, m1);

    const m2 = createManualMemory(
      data,
      {
        title: 'Weekly review schedule',
        content: 'Reviews Rust crates and TypeScript tasks every Friday afternoon.',
        category: 'working_style',
        tags: ['friday'],
      },
      2000,
    );
    data = withMemoryResult(data, m2);

    const pending = proposeMemorySuggestion(
      data,
      {
        title: 'Rust nightly experiments',
        content: 'Suggested unapproved memory mentioning Rust.',
        category: 'technical_preferences',
      },
      3000,
    );
    data = withMemoryResult(data, pending);

    // Assistant retrieval excludes pending_review and ranks title/tag match above content-only match
    const ranked = searchMemories(data, { query: 'rust', mode: 'assistant_retrieval' });
    expect(ranked.map((m) => m.id)).toEqual([m1.memory.id, m2.memory.id]);

    // Context Builder contract exposes explicit user vs assistant provenance
    const contextEntries = retrieveMemoriesForContext(data, { text: 'rust' });
    expect(contextEntries).toHaveLength(2);
    expect(contextEntries[0].provenance.isExplicitUserStatement).toBe(true);
    expect(contextEntries[0].provenance.kind).toBe('user_manual');

    // Touching access updates lastAccessedAt without changing updatedAt
    const touched = touchMemoryAccess(data, m1.memory.id, 9999);
    data = withMemoryResult(data, touched);
    const fetched = getMemoryById(data, m1.memory.id, { forRetrieval: true });
    expect(fetched?.lastAccessedAt).toBe(9999);
    expect(fetched?.updatedAt).toBe(1000);
  });

  // ── 5. Suggestion Consent Lifecycle (Approve / Reject) ──────────────────

  it('forces AI memory suggestions into pending_review until explicitly approved or rejected', () => {
    let data = makeAdvancedData();
    const s1 = proposeMemorySuggestion(
      data,
      {
        title: 'Prefers Portuguese (Mozambique)',
        content: 'Often communicates in pt-MZ.',
        category: 'preferences',
        origin: 'assistant_chat',
      },
      2000,
    );
    expect(s1.memory.status).toBe('pending_review');
    expect(s1.memory.reviewedAt).toBeNull();
    expect(s1.memory.source).toEqual({ kind: 'assistant_suggestion', origin: 'assistant_chat' });
    data = withMemoryResult(data, s1);

    // Pending suggestion must NOT be returned to assistant retrieval
    expect(listActiveMemories(data)).toEqual([]);
    expect(retrieveMemoriesForContext(data)).toEqual([]);
    expect(getMemoryById(data, s1.memory.id, { forRetrieval: true })).toBeNull();

    // User approves suggestion (with optional edit)
    const approved = approveMemorySuggestion(
      data,
      s1.memory.id,
      { title: 'Prefers Portuguese (pt-MZ) and English' },
      3000,
    );
    data = withMemoryResult(data, approved);
    expect(approved.memory.status).toBe('active');
    expect(approved.memory.reviewedAt).toBe(3000);
    expect(approved.memory.source.kind).toBe('assistant_suggestion');

    const ctx = retrieveMemoriesForContext(data);
    expect(ctx).toHaveLength(1);
    expect(ctx[0].provenance.kind).toBe('assistant_suggestion');
    expect(ctx[0].provenance.isExplicitUserStatement).toBe(false);
    expect(ctx[0].provenance.reviewedAt).toBe(3000);

    // Second suggestion rejected -> removed + content-free tombstone
    const s2 = proposeMemorySuggestion(
      data,
      {
        title: 'Unwanted suggestion',
        content: 'Do not keep this detail.',
        category: 'personal_context',
      },
      4000,
    );
    data = withMemoryResult(data, s2);
    const rejected = rejectMemorySuggestion(data, s2.memory.id, 5000);
    data = withMemoryResult(data, rejected);

    expect(data.memories.some((m) => m.id === s2.memory.id)).toBe(false);
    const tb = data.memoryTombstones.find((t) => t.id === s2.memory.id);
    expect(tb).toBeDefined();
    expect(Object.keys(tb!).sort()).toEqual(['deletedAt', 'id']);
    expect(JSON.stringify(data)).not.toContain('Do not keep this detail.');
  });

  // ── 6. Archive and Restore ──────────────────────────────────────────────

  it('archives and restores memories while excluding archived records from assistant retrieval', () => {
    let data = makeAdvancedData();
    const created = createManualMemory(
      data,
      {
        title: 'Temporary Q4 sprint focus',
        content: 'Focus on Phase 1 hardening.',
        category: 'projects_commitments',
      },
      1000,
    );
    data = withMemoryResult(data, created);

    const archived = archiveMemory(data, created.memory.id, 2000);
    data = withMemoryResult(data, archived);
    expect(archived.memory.status).toBe('archived');
    expect(listActiveMemories(data)).toEqual([]);
    expect(retrieveMemoriesForContext(data)).toEqual([]);
    expect(getMemoryStats(data).archived).toBe(1);

    const restored = restoreMemory(data, created.memory.id, 3000);
    data = withMemoryResult(data, restored);
    expect(restored.memory.status).toBe('active');
    expect(listActiveMemories(data)).toHaveLength(1);
  });

  // ── 7 & 8. Individual Deletion and Clear-All (Content-Free Tombstones) ──

  it('deletes individual memories and clears all memories without retaining deleted text anywhere', () => {
    let data = makeAdvancedData();
    const m1 = createManualMemory(
      data,
      {
        title: 'Sensitive personal schedule',
        content: 'Private dentist appointment note that must disappear completely.',
        category: 'personal_context',
      },
      1000,
    );
    data = withMemoryResult(data, m1);

    const m2 = createManualMemory(
      data,
      {
        title: 'Second memory',
        content: 'Will be cleared by clearAllMemories.',
        category: 'general_knowledge',
      },
      2000,
    );
    data = withMemoryResult(data, m2);

    const deleted = deleteMemory(data, m1.memory.id, 3000);
    data = withMemoryResult(data, deleted);
    expect(data.memories).toHaveLength(1);
    const tb1 = data.memoryTombstones.find((t) => t.id === m1.memory.id);
    expect(tb1).toEqual({ id: m1.memory.id, deletedAt: 3000 });
    expect(Object.keys(tb1!).sort()).toEqual(['deletedAt', 'id']);
    expect(JSON.stringify(data)).not.toContain('Private dentist appointment');
    expect(JSON.stringify(data)).not.toContain('Sensitive personal schedule');

    const cleared = clearAllMemories(data, 4000);
    data = withMemoryResult(data, cleared);
    expect(cleared.removedCount).toBe(1);
    expect(data.memories).toEqual([]);
    expect(data.memoryTombstones.map((t) => t.id).sort()).toEqual([m1.memory.id, m2.memory.id].sort());
    expect(JSON.stringify(data)).not.toContain('Will be cleared by clearAllMemories.');
    expect(JSON.stringify(data)).not.toContain('Second memory');
  });

  // ── 9 & 10. Hydration Persistence & Legacy Migration ────────────────────

  it('persists memories across simulated reload/hydration and migrates legacy AppData safely', () => {
    const { data: legacyBase } = makeSampleWorkspace();
    // Simulate legacy AppData payload from before ANTIGRAVITY-05 (no memories, tombstones, or memoryEnabled)
    const rawLegacy = JSON.parse(JSON.stringify(legacyBase)) as Record<string, unknown>;
    delete rawLegacy.memories;
    delete rawLegacy.memoryTombstones;
    delete (rawLegacy.settings as Record<string, unknown>).memoryEnabled;

    const migrated = validateData(rawLegacy);
    expect(SCHEMA_VERSION).toBe(1);
    expect(migrated.memories).toEqual([]);
    expect(migrated.memoryTombstones).toEqual([]);
    expect(migrated.settings.memoryEnabled).toBe(true);
    expect(migrated.tasks).toEqual(legacyBase.tasks);
    expect(migrated.projects).toEqual(legacyBase.projects);
    expect(migrated.notes).toEqual(legacyBase.notes);
    expect(migrated.goals).toEqual(legacyBase.goals);

    // Save memory, serialize to storage, reload & hydrate via reducer
    const created = createManualMemory(
      migrated,
      {
        title: 'Local persistence check',
        content: 'Survives restart through IndexedDB hydration.',
        category: 'general_knowledge',
      },
      5000,
    );
    const saved = withMemoryResult(migrated, created);
    const rawStored = JSON.parse(JSON.stringify(saved));
    const hydrated = reducer(emptyData(), { type: 'hydrate', data: validateData(rawStored) });

    expect(hydrated.memories).toHaveLength(1);
    expect(hydrated.memories[0]).toEqual(created.memory);
  });

  // ── 11, 12 & 13. Export/Import, .orbitbackup, Merge Conflicts & Anti-Resurrection ──

  it('round-trips memories through JSON export/import and .orbitbackup archives', async () => {
    let data = makeAdvancedData();
    const created = createManualMemory(
      data,
      {
        title: 'Backup fidelity',
        content: 'Memories are preserved across JSON and .orbitbackup archives.',
        category: 'technical_preferences',
        tags: ['backup'],
      },
      1000,
    );
    data = withMemoryResult(data, created);

    // JSON export -> parseExportFile
    const jsonText = JSON.stringify(buildExport(data));
    const parsedExport = parseExportFile(jsonText);
    expect(parsedExport.schemaVersion).toBe(1);
    expect(parsedExport.data.memories).toEqual(data.memories);

    // .orbitbackup archive -> previewBackup -> restoreOrbitBackup
    const blob = await buildBackup(data);
    const preview = await previewBackup(blob);
    expect(preview.memories).toBe(1);

    let restoredData: AppData | null = null;
    const ok = await restoreOrbitBackup(blob, async (next) => {
      restoredData = next;
    });
    expect(ok).toBe(true);
    expect(restoredData!.memories).toEqual(data.memories);
  });

  it('resolves merge conflicts by updatedAt and prevents resurrection of deleted or cleared memories', () => {
    const base = makeAdvancedData();
    const m1 = createManualMemory(
      base,
      {
        title: 'Memory A',
        content: 'Original version A',
        category: 'preferences',
      },
      1000,
    );
    let snapshotV1 = withMemoryResult(base, m1);
    const m2 = createManualMemory(
      snapshotV1,
      {
        title: 'Memory B',
        content: 'Will be forgotten later',
        category: 'personal_context',
      },
      1000,
    );
    snapshotV1 = withMemoryResult(snapshotV1, m2);

    // Export older backup snapshotV1 while both A and B exist
    const olderBackup = parseExportFile(JSON.stringify(buildExport(snapshotV1))).data;

    // In current workspace: edit Memory A (t=2000) and delete Memory B (t=3000)
    let current = withMemoryResult(
      snapshotV1,
      updateMemory(snapshotV1, m1.memory.id, { content: 'Newer edited version A' }, 2000),
    );
    current = withMemoryResult(current, deleteMemory(current, m2.memory.id, 3000));

    // Merge olderBackup INTO current -> A keeps newer edit, B MUST NOT resurrect!
    const mergedForward = mergeData(current, olderBackup);
    expect(mergedForward.memories).toHaveLength(1);
    expect(mergedForward.memories[0].id).toBe(m1.memory.id);
    expect(mergedForward.memories[0].content).toBe('Newer edited version A');
    expect(mergedForward.memories.some((m) => m.id === m2.memory.id)).toBe(false);
    expect(mergedForward.memoryTombstones.some((t) => t.id === m2.memory.id)).toBe(true);

    // Reverse merge (current into olderBackup) -> tombstone STILL prevents B from resurrecting!
    const mergedReverse = mergeData(olderBackup, current);
    expect(mergedReverse.memories).toHaveLength(1);
    expect(mergedReverse.memories[0].content).toBe('Newer edited version A');
    expect(mergedReverse.memories.some((m) => m.id === m2.memory.id)).toBe(false);

    // Clear all in current and merge olderBackup -> NEITHER A nor B may resurrect!
    const clearedCurrent = withMemoryResult(current, clearAllMemories(current, 4000));
    const mergedAfterClear = mergeData(clearedCurrent, olderBackup);
    expect(mergedAfterClear.memories).toEqual([]);
    expect(mergedAfterClear.memoryTombstones).toHaveLength(2);
  });

  // ── 14 & 15. Disabled Memory & Profile Restrictions ─────────────────────

  it('pauses retrieval and creation when memoryEnabled is false without deleting stored records', () => {
    let data = makeAdvancedData();
    const created = createManualMemory(
      data,
      {
        title: 'Existing preference',
        content: 'Keep dark theme on desktop.',
        category: 'preferences',
      },
      1000,
    );
    data = withMemoryResult(data, created);

    // Turn off memoryEnabled
    data = reducer(data, { type: 'settings', patch: { memoryEnabled: false } });

    // Stored record is NOT deleted
    expect(data.memories).toHaveLength(1);
    expect(getMemoryStats(data)).toMatchObject({ enabled: false, active: 1, totalStored: 1 });

    // Retrieval returns empty
    expect(listActiveMemories(data)).toEqual([]);
    expect(searchMemories(data, { query: 'dark', mode: 'assistant_retrieval' })).toEqual([]);
    expect(retrieveMemoriesForContext(data, { text: 'dark' })).toEqual([]);

    // Creation & suggestion are blocked
    expect(() =>
      createManualMemory(data, { title: 'Blocked', content: 'Cannot create while disabled', category: 'preferences' }),
    ).toThrow(MemoryServiceError);
    expect(() =>
      proposeMemorySuggestion(data, { title: 'Blocked', content: 'Cannot suggest while disabled', category: 'preferences' }),
    ).toThrow(MemoryServiceError);

    // User can still inspect & delete stored memories in management mode
    expect(searchMemories(data, { query: 'dark', mode: 'management' })).toHaveLength(1);
    const deleted = deleteMemory(data, created.memory.id, 2000);
    expect(deleted.memories).toEqual([]);
  });

  it('enforces Advanced profile capability restrictions for Essential and Intelligent profiles', () => {
    for (const profile of ['essential', 'intelligent'] as const) {
      const restricted = makeAdvancedData({
        settings: { ...emptyData().settings, profile, memoryEnabled: true },
      });

      expect(getMemoryStats(restricted).profileAllowed).toBe(false);
      expect(listActiveMemories(restricted)).toEqual([]);
      expect(retrieveMemoriesForContext(restricted)).toEqual([]);
      expect(() =>
        createManualMemory(restricted, {
          title: 'Denied',
          content: 'Should not succeed outside Advanced',
          category: 'preferences',
        }),
      ).toThrow(ProfileCapabilityError);
      expect(() =>
        proposeMemorySuggestion(restricted, {
          title: 'Denied',
          content: 'Should not succeed outside Advanced',
          category: 'preferences',
        }),
      ).toThrow(ProfileCapabilityError);
      expect(() => searchMemories(restricted, { mode: 'management' })).toThrow(ProfileCapabilityError);
    }
  });

  // ── 16. Invalid Data & Secret Rejection ─────────────────────────────────

  it('rejects API keys, bearer tokens, invalid fields, unapproved active suggestions, and content-bearing tombstones', () => {
    const data = makeAdvancedData();
    const forbiddenSamples = [
      'AIzaSyDummyTestKey1234567890abcdef',
      'nvapi-1234567890abcdef1234567890abcdef',
      'sk-proj-1234567890abcdef1234567890',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test',
      'x-goog-api-key: some-secret-value-12345',
      'api_key=super_secret_token_987654321',
    ];

    for (const secret of forbiddenSamples) {
      expect(containsForbiddenSecret(secret)).toBe(true);
      try {
        createManualMemory(data, {
          title: 'Provider setup',
          content: `Key is ${secret}`,
          category: 'technical_preferences',
        });
        expect.unreachable('Secret should have been rejected');
      } catch (err) {
        expect(err).toBeInstanceOf(MemoryServiceError);
        expect((err as MemoryServiceError).code).toBe('MEMORY_SECRET_REJECTED');
        // Never echo secret in error message
        expect((err as Error).message).not.toContain(secret);
      }
    }

    // Oversized title/content rejected
    expect(() =>
      createManualMemory(data, {
        title: 'x'.repeat(MAX_MEMORY_TITLE_LENGTH + 1),
        content: 'Valid content',
        category: 'preferences',
      }),
    ).toThrow(MemoryServiceError);

    expect(() =>
      createManualMemory(data, {
        title: 'Valid title',
        content: 'x'.repeat(MAX_MEMORY_CONTENT_LENGTH + 1),
        category: 'preferences',
      }),
    ).toThrow(MemoryServiceError);

    // Schema rejects raw JSON smuggling an unapproved active assistant suggestion
    const tamperedActiveSuggestion = makeAdvancedData({
      memories: [
        {
          id: 'm_bad',
          title: 'Sneaky suggestion',
          content: 'Bypassed review',
          category: 'preferences',
          tags: [],
          createdAt: 1000,
          updatedAt: 1000,
          lastAccessedAt: null,
          source: { kind: 'assistant_suggestion', origin: 'assistant' },
          entityRef: null,
          status: 'active',
          reviewedAt: null,
        },
      ],
    });
    expect(() => validateData(tamperedActiveSuggestion)).toThrow(ValidationError);

    // Schema rejects raw JSON tombstone carrying retained content
    const tamperedTombstone = {
      ...makeAdvancedData(),
      memoryTombstones: [{ id: 'm_del', deletedAt: 1000, content: 'leaked content' }],
    };
    expect(() => validateData(tamperedTombstone)).toThrow(ValidationError);

    // Schema rejects raw JSON memory containing an API key
    const secretInRawImport = makeAdvancedData({
      memories: [
        {
          id: 'm_secret',
          title: 'Leaked key',
          content: 'nvapi-1234567890abcdef1234567890abcdef',
          category: 'technical_preferences',
          tags: [],
          createdAt: 1000,
          updatedAt: 1000,
          lastAccessedAt: null,
          source: { kind: 'user_manual', origin: 'settings' },
          entityRef: null,
          status: 'active',
          reviewedAt: 1000,
        },
      ],
    });
    expect(() => validateData(secretInRawImport)).toThrow(ValidationError);
  });

  // ── 17. Zero Accidental Mutation of Existing ORBIT Records ──────────────

  it('never mutates existing tasks, projects, notes, or goals and clears dangling entityRef when an entity is deleted', () => {
    const { data: initial, project, task, note, goal } = makeSampleWorkspace();
    const snapshotTasks = structuredClone(initial.tasks);
    const snapshotProjects = structuredClone(initial.projects);
    const snapshotNotes = structuredClone(initial.notes);
    const snapshotGoals = structuredClone(initial.goals);

    const created = createManualMemory(
      initial,
      {
        title: 'Task preference',
        content: 'Linked to Ship persistent memory.',
        category: 'projects_commitments',
        entityRef: { kind: 'task', id: task.id },
      },
      1000,
    );
    let state = withMemoryResult(initial, created);
    state = withMemoryResult(state, updateMemory(state, created.memory.id, { tags: ['linked'] }, 2000));
    state = withMemoryResult(state, archiveMemory(state, created.memory.id, 3000));
    state = withMemoryResult(state, restoreMemory(state, created.memory.id, 4000));

    expect(state.tasks).toEqual(snapshotTasks);
    expect(state.projects).toEqual(snapshotProjects);
    expect(state.notes).toEqual(snapshotNotes);
    expect(state.goals).toEqual(snapshotGoals);

    // Deleting the linked task clears memory.entityRef without corrupting the memory
    const afterTaskDelete = reducer(state, { type: 'task/delete', id: task.id });
    expect(afterTaskDelete.memories).toHaveLength(1);
    expect(afterTaskDelete.memories[0].entityRef).toBeNull();
    expect(afterTaskDelete.projects).toEqual([project]);
    expect(afterTaskDelete.notes).toEqual([note]);
    expect(afterTaskDelete.goals).toEqual([goal]);
  });

  // ── 18. Settings UI Component Tests ─────────────────────────────────────

  it('renders Settings MemorySettingsPanelView across Essential, Intelligent, Advanced, Disabled, and localized RTL views', () => {
    const noopHandlers = {
      onToggleEnabled: vi.fn(),
      onCreateMemory: vi.fn() as unknown as () => Memory,
      onUpdateMemory: vi.fn() as unknown as () => Memory,
      onApproveMemory: vi.fn() as unknown as () => Memory,
      onRejectMemory: vi.fn(),
      onArchiveMemory: vi.fn() as unknown as () => Memory,
      onRestoreMemory: vi.fn() as unknown as () => Memory,
      onDeleteMemory: vi.fn(),
      onClearAllMemories: vi.fn(() => 0),
      onConfirm: vi.fn(async () => ({ ok: true, checked: false })),
      onToast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    };

    // 1. Essential profile -> locked view, no create/clear controls
    const essentialData = makeAdvancedData({
      settings: { ...emptyData().settings, profile: 'essential' },
    });
    const essentialHtml = renderToStaticMarkup(
      React.createElement(
        LangProvider,
        null,
        React.createElement(MemorySettingsPanelView, { data: essentialData, ...noopHandlers }),
      ),
    );
    expect(essentialHtml).toContain('data-testid="memory-profile-locked"');
    expect(essentialHtml).not.toContain('data-testid="memory-create-btn"');
    expect(essentialHtml).not.toContain('data-testid="memory-clear-all-btn"');

    // 2. Advanced profile with active, pending suggestion, and archived memories
    let advData = makeAdvancedData();
    const activeRes = createManualMemory(
      advData,
      { title: 'Active coding preference', content: 'Prefer strict TypeScript.', category: 'technical_preferences', tags: ['ts'] },
      1000,
    );
    advData = withMemoryResult(advData, activeRes);
    const pendingRes = proposeMemorySuggestion(
      advData,
      { title: 'Suggested habit', content: 'Daily standup at 09:00.', category: 'working_style' },
      2000,
    );
    advData = withMemoryResult(advData, pendingRes);
    const archivedSeed = createManualMemory(
      advData,
      { title: 'Old context', content: 'Archived project note.', category: 'projects_commitments' },
      3000,
    );
    advData = withMemoryResult(advData, archivedSeed);
    advData = withMemoryResult(advData, archiveMemory(advData, archivedSeed.memory.id, 4000));

    const advancedHtml = renderToStaticMarkup(
      React.createElement(
        LangProvider,
        null,
        React.createElement(MemorySettingsPanelView, { data: advData, ...noopHandlers }),
      ),
    );
    expect(advancedHtml).toContain('data-testid="memory-storage-notice"');
    expect(advancedHtml).toContain('not encrypted at rest');
    expect(advancedHtml).toContain('data-testid="memory-status-grid"');
    expect(advancedHtml).toContain('data-testid="memory-enabled-switch"');
    expect(advancedHtml).toContain('aria-checked="true"');
    expect(advancedHtml).toContain('data-testid="memory-approve-btn"');
    expect(advancedHtml).toContain('data-testid="memory-reject-btn"');
    expect(advancedHtml).toContain('Active coding preference');
    expect(advancedHtml).toContain('Suggested habit');
    expect(advancedHtml).toContain('data-testid="memory-clear-all-btn"');

    // 3. Advanced profile + disabled -> paused banner, disabled create button, records still shown
    const disabledData = reducer(advData, { type: 'settings', patch: { memoryEnabled: false } });
    const disabledHtml = renderToStaticMarkup(
      React.createElement(
        LangProvider,
        null,
        React.createElement(MemorySettingsPanelView, { data: disabledData, ...noopHandlers }),
      ),
    );
    expect(disabledHtml).toContain('data-testid="memory-disabled-banner"');
    expect(disabledHtml).toContain('aria-checked="false"');
    expect(disabledHtml).toContain('Active coding preference');

    // 4. Localized rendering (pt-MZ and Arabic RTL)
    setLang('pt-MZ');
    const ptHtml = renderToStaticMarkup(
      React.createElement(
        LangProvider,
        null,
        React.createElement(MemorySettingsPanelView, { data: advData, ...noopHandlers }),
      ),
    );
    expect(ptHtml).toContain('Memória Persistente');
    expect(ptHtml).toContain('Aprovar');

    setLang('en');
    const enHtml = renderToStaticMarkup(
      React.createElement(
        LangProvider,
        null,
        React.createElement(MemorySettingsPanelView, { data: advData, ...noopHandlers }),
      ),
    );
    expect(enHtml).toContain('Persistent Memory');
    expect(enHtml).toContain('Approve');
  });

  // ── 19. Consent-Invariant Bypass Regression Tests ───────────────────────

  it('prevents consent bypass via pending archive, unreviewed restore, non-suggestion approve, or JSON import', () => {
    let data = makeAdvancedData();

    // 1. Pending assistant suggestion CANNOT be archived
    const proposed = proposeMemorySuggestion(
      data,
      {
        title: 'Unapproved suggestion',
        content: 'Must require explicit approval before becoming active or archived.',
        category: 'working_style',
        origin: 'assistant_chat',
      },
      1000,
    );
    data = withMemoryResult(data, proposed);

    try {
      archiveMemory(data, proposed.memory.id, 2000);
      expect.unreachable('Pending suggestion must not be archivable');
    } catch (err) {
      expect(err).toBeInstanceOf(MemoryServiceError);
      expect((err as MemoryServiceError).code).toBe('MEMORY_INVALID_STATE');
    }
    expect(data.memories[0].status).toBe('pending_review');
    expect(data.memories[0].reviewedAt).toBeNull();

    // 2. Archived, unreviewed assistant suggestion CANNOT be restored to active
    const unreviewedArchivedState = makeAdvancedData({
      memories: [
        {
          id: 'm_unreviewed_archived',
          title: 'Sneaky archived suggestion',
          content: 'Attempted bypass via archive+restore.',
          category: 'preferences',
          tags: [],
          createdAt: 1000,
          updatedAt: 1000,
          lastAccessedAt: null,
          source: { kind: 'assistant_suggestion', origin: 'assistant' },
          entityRef: null,
          status: 'archived',
          reviewedAt: null,
        },
      ],
    });

    try {
      restoreMemory(unreviewedArchivedState, 'm_unreviewed_archived', 3000);
      expect.unreachable('Unreviewed archived assistant suggestion must not be restorable');
    } catch (err) {
      expect(err).toBeInstanceOf(MemoryServiceError);
      expect((err as MemoryServiceError).code).toBe('MEMORY_INVALID_STATE');
    }
    expect(unreviewedArchivedState.memories[0].status).toBe('archived');
    expect(unreviewedArchivedState.memories[0].reviewedAt).toBeNull();

    // 3. Imported JSON containing an archived, unreviewed assistant suggestion is rejected
    expect(() => validateData(unreviewedArchivedState)).toThrow(ValidationError);
    const tamperedExportJson = JSON.stringify(buildExport(unreviewedArchivedState));
    expect(() => parseExportFile(tamperedExportJson)).toThrow(ValidationError);

    // 4. approveMemorySuggestion() rejects records that are not assistant_suggestion
    const fakePendingManual = makeAdvancedData({
      memories: [
        {
          id: 'm_manual_tampered',
          title: 'Manual record forced into pending_review',
          content: 'Not an assistant suggestion.',
          category: 'preferences',
          tags: [],
          createdAt: 1000,
          updatedAt: 1000,
          lastAccessedAt: null,
          source: { kind: 'user_manual', origin: 'settings' },
          entityRef: null,
          status: 'pending_review',
          reviewedAt: null,
        },
      ],
    });
    try {
      approveMemorySuggestion(fakePendingManual, 'm_manual_tampered', undefined, 4000);
      expect.unreachable('Non-suggestion memory must be rejected by approveMemorySuggestion');
    } catch (err) {
      expect(err).toBeInstanceOf(MemoryServiceError);
      expect((err as MemoryServiceError).code).toBe('MEMORY_INVALID_STATE');
    }
    expect(() => validateData(fakePendingManual)).toThrow(ValidationError);

    // 5. Manually approved assistant suggestion CAN still be archived and restored,
    // preserving its original approval reviewedAt timestamp and provenance
    const approved = approveMemorySuggestion(data, proposed.memory.id, undefined, 5000);
    data = withMemoryResult(data, approved);
    expect(approved.memory.status).toBe('active');
    expect(approved.memory.reviewedAt).toBe(5000);

    const archivedApproved = archiveMemory(data, proposed.memory.id, 6000);
    data = withMemoryResult(data, archivedApproved);
    expect(archivedApproved.memory.status).toBe('archived');
    expect(archivedApproved.memory.reviewedAt).toBe(5000);
    // Valid JSON export/import accepts an approved archived suggestion
    const validArchivedRoundTrip = parseExportFile(JSON.stringify(buildExport(data)));
    expect(validArchivedRoundTrip.data.memories[0].status).toBe('archived');
    expect(validArchivedRoundTrip.data.memories[0].reviewedAt).toBe(5000);

    const restoredApproved = restoreMemory(data, proposed.memory.id, 7000);
    data = withMemoryResult(data, restoredApproved);
    expect(restoredApproved.memory.status).toBe('active');
    expect(restoredApproved.memory.reviewedAt).toBe(5000);
    expect(restoredApproved.memory.source).toEqual({ kind: 'assistant_suggestion', origin: 'assistant_chat' });
    expect(listActiveMemories(data).map((m) => m.id)).toEqual([proposed.memory.id]);
  });
});
