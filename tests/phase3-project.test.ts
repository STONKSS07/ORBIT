import { describe, it, expect } from 'vitest';
import { validateData } from '../src/data/schema';
import { SCHEMA_VERSION, type AppData, type Project, emptyData } from '../src/data/types';
import { reducer } from '../src/data/store';

function projectOverrides(partial: Partial<Project>): Project {
  return {
    id: 'p_1',
    name: 'Project',
    description: '',
    status: 'active',
    priority: 'medium',
    startDate: null,
    deadline: null,
    archived: false,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

function dataWithProjects(projects: Project[]): AppData {
  const d = emptyData();
  d.projects = projects;
  return d;
}

/** Minimal in-memory store mirroring StoreProvider's reducer+dispatch wiring. */
function createTestStore(initialProject: Project) {
  let data: AppData = emptyData();
  data.projects = [initialProject];
  function dispatch(action: any) {
    data = reducer(data, action);
  }
  const get = () => data;
  return { dispatch, get };
}

describe('Phase 3 — project modelAssetId compatibility', () => {
  it('accepts a project without modelAssetId (legacy)', () => {
    const d = dataWithProjects([projectOverrides({})]);
    delete (d.projects[0] as Project).modelAssetId;
    expect(() => validateData(d)).not.toThrow();
  });

  it('accepts modelAssetId as a string', () => {
    const d = dataWithProjects([projectOverrides({ modelAssetId: 'asset_123' })]);
    expect(() => validateData(d)).not.toThrow();
  });

  it('accepts modelAssetId as null', () => {
    const d = dataWithProjects([projectOverrides({ modelAssetId: null })]);
    expect(() => validateData(d)).not.toThrow();
  });

  it('accepts modelAssetId as undefined', () => {
    const d = dataWithProjects([projectOverrides({ modelAssetId: undefined })]);
    expect(() => validateData(d)).not.toThrow();
  });

  it('rejects modelAssetId of invalid type (number)', () => {
    const d = dataWithProjects([projectOverrides({ modelAssetId: 123 as unknown as string })]);
    expect(() => validateData(d)).toThrow();
  });

  it('rejects modelAssetId of invalid type (object)', () => {
    const d = dataWithProjects([projectOverrides({ modelAssetId: {} as unknown as string })]);
    expect(() => validateData(d)).toThrow();
  });

  it('keeps SCHEMA_VERSION unchanged', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});

describe('Phase 3 — modelAssetId preservation on edit', () => {
  const withModel = projectOverrides({ modelAssetId: 'asset_abc' });

  it('editing only the project name preserves the existing GLB reference', () => {
    const { dispatch, get } = createTestStore(withModel);
    dispatch({ type: 'project/upsert', project: { ...get().projects[0], name: 'Renamed' } });
    const p = get().projects[0];
    expect(p.name).toBe('Renamed');
    expect(p.modelAssetId).toBe('asset_abc');
  });

  it('explicit model removal sets the reference to null', () => {
    const { dispatch, get } = createTestStore(withModel);
    dispatch({ type: 'project/upsert', project: { ...get().projects[0], modelAssetId: null } });
    expect(get().projects[0].modelAssetId).toBeNull();
  });

  it('replacing the model updates the reference', () => {
    const { dispatch, get } = createTestStore(withModel);
    dispatch({ type: 'project/upsert', project: { ...get().projects[0], modelAssetId: 'asset_xyz' } });
    expect(get().projects[0].modelAssetId).toBe('asset_xyz');
  });

  it('a project without a model keeps null when edited', () => {
    const { dispatch, get } = createTestStore(projectOverrides({ modelAssetId: null }));
    dispatch({ type: 'project/upsert', project: { ...get().projects[0], name: 'Renamed' } });
    expect(get().projects[0].modelAssetId).toBeNull();
  });
});

