/**
 * Gerenciamento de ciclo de vida e libertação de recursos GPU.
 * Conjuntos de recursos evitam libertações repetidas de objetos partilhados.
 */
import * as THREE from 'three';

export class ResourceTracker {
  private geometries = new Set<THREE.BufferGeometry>();
  private materials = new Set<THREE.Material>();
  private textures = new Set<THREE.Texture>();
  private imageBitmaps = new Set<ImageBitmap>();
  private disposed = false;

  trackGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    if (this.disposed) throw new Error('ResourceTracker already disposed');
    this.geometries.add(geometry);
    return geometry;
  }

  trackMaterial(material: THREE.Material): THREE.Material {
    if (this.disposed) throw new Error('ResourceTracker already disposed');
    this.materials.add(material);
    return material;
  }

  trackTexture(texture: THREE.Texture): THREE.Texture {
    if (this.disposed) throw new Error('ResourceTracker already disposed');
    this.textures.add(texture);
    return texture;
  }

  trackImageBitmap(bitmap: ImageBitmap): ImageBitmap {
    if (this.disposed) throw new Error('ResourceTracker already disposed');
    this.imageBitmaps.add(bitmap);
    return bitmap;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const geometry of this.geometries) {
      geometry.dispose();
    }
    this.geometries.clear();

    for (const material of this.materials) {
      material.dispose();
    }
    this.materials.clear();

    for (const texture of this.textures) {
      texture.dispose();
    }
    this.textures.clear();

    for (const bitmap of this.imageBitmaps) {
      bitmap.close();
    }
    this.imageBitmaps.clear();
  }

  isDisposed(): boolean {
    return this.disposed;
  }
}
