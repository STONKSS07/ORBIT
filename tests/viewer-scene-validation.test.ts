import { describe, it, expect } from 'vitest';
import { Project3DViewer } from '../src/graphics3d/viewer';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

const canvas = {} as HTMLCanvasElement;

function createViewer() {
  return new Project3DViewer({ canvas, onStatus: () => undefined, reducedMotion: false });
}

function mesh(overrides: Record<string, any> = {}): any {
  return {
    isMesh: true,
    type: 'Mesh',
    geometry: {
      attributes: { position: { count: 4 } },
      index: { count: 6 },
      morphAttributes: {},
    },
    material: {},
    ...overrides,
  };
}

function sceneWith(objects: any[]): any {
  return {
    traverse: (cb: (o: any) => void) => {
      cb({ isMesh: false }); // the scene itself is a node, not a mesh
      for (const o of objects) cb(o);
    },
  };
}

function gltf(objects: any[], animations: any[] = []): GLTF {
  return { scene: sceneWith(objects), animations } as unknown as GLTF;
}

describe('Phase 3 — post-loader scene validation (validateScene)', () => {
  it('accepts a valid minimal scene', () => {
    const v = createViewer();
    expect(() => (v as any).validateScene(gltf([mesh()]))).not.toThrow();
  });

  it('rejects GLTF animations', () => {
    const v = createViewer();
    expect(() => (v as any).validateScene(gltf([mesh()], [{}]))).toThrow(/animations/i);
  });

  it('rejects SkinnedMesh', () => {
    const v = createViewer();
    expect(() => (v as any).validateScene(gltf([mesh({ type: 'SkinnedMesh' })]))).toThrow(/skinned/i);
  });

  it('rejects morph targets / morph attributes', () => {
    const v = createViewer();
    const m = mesh();
    m.geometry.morphAttributes = { position: [{} as any] };
    expect(() => (v as any).validateScene(gltf([m]))).toThrow(/morph/i);
  });

  it('rejects excess scene nodes (limit 256)', () => {
    const v = createViewer();
    const objects = Array.from({ length: 257 }, () => ({ isMesh: false }));
    expect(() => (v as any).validateScene(gltf(objects))).toThrow(/nodes/i);
  });

  it('rejects excess meshes (limit 64)', () => {
    const v = createViewer();
    const objects = Array.from({ length: 65 }, () => mesh());
    expect(() => (v as any).validateScene(gltf(objects))).toThrow(/meshes/i);
  });

  it('rejects excess vertices (limit 200,000)', () => {
    const v = createViewer();
    const m = mesh();
    m.geometry.attributes.position = { count: 200001 };
    expect(() => (v as any).validateScene(gltf([m]))).toThrow(/vertices/i);
  });

  it('rejects excess triangles (limit 100,000)', () => {
    const v = createViewer();
    const m = mesh();
    m.geometry.index = { count: 300003 };
    expect(() => (v as any).validateScene(gltf([m]))).toThrow(/triangles/i);
  });

  it('rejects excess unique materials (limit 32)', () => {
    const v = createViewer();
    const objects = Array.from({ length: 33 }, (_, i) => mesh({ material: { id: `mat-${i}` } }));
    expect(() => (v as any).validateScene(gltf(objects))).toThrow(/materials/i);
  });

  it('rejects excess unique textures (limit 8)', () => {
    const v = createViewer();
    const objects = Array.from({ length: 9 }, (_, i) =>
      mesh({ material: { map: { isTexture: true, image: { width: 8, height: 8 } } } }),
    );
    // Each material references a distinct texture object → 9 unique textures.
    expect(() => (v as any).validateScene(gltf(objects))).toThrow(/textures/i);
  });

  it('does not double-count shared textures', () => {
    const v = createViewer();
    const shared = { isTexture: true, image: { width: 8, height: 8 } };
    const objects = [mesh({ material: { map: shared } }), mesh({ material: { map: shared } })];
    expect(() => (v as any).validateScene(gltf(objects))).not.toThrow();
  });

  it('rejects oversized decoded texture dimensions (limit 1024x1024)', () => {
    const v = createViewer();
    const m = mesh({ material: { map: { isTexture: true, image: { width: 2048, height: 64 } } } });
    expect(() => (v as any).validateScene(gltf([m]))).toThrow(/texture/i);
  });

  it('rejects excess estimated decoded texture memory (limit 16 MiB)', () => {
    const v = createViewer();
    // 8 distinct textures of 1024x1024 → 32 MiB estimated, within count (8) and
    // dimension (1024) limits, but over the 16 MiB memory limit.
    const objects = Array.from({ length: 8 }, () =>
      mesh({ material: { map: { isTexture: true, image: { width: 1024, height: 1024 } } } }),
    );
    expect(() => (v as any).validateScene(gltf(objects))).toThrow(/memory|16 MiB/i);
  });

  it('counts actual node/mesh/vertex/triangle totals from the scene', () => {
    const v = createViewer();
    const m = mesh();
    m.geometry.attributes.position = { count: 12 };
    m.geometry.index = { count: 30 }; // 10 triangles
    const thrown = (v as any).validateScene(gltf([m, m]));
    expect(thrown).toBeUndefined();
  });
});
