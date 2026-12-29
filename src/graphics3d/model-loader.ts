/**
 * Carregador de modelos GLB usando GLTFLoader do Three.js addons.
 * Suporta carregamento por URL e por ArrayBuffer em memória (isolado).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { ModelInfo } from './types';

export class ModelLoader {
  private loader: GLTFLoader;
  private url: string;

  constructor(url: string) {
    this.loader = new GLTFLoader();
    this.url = url;
  }

  /**
   * Carrega o modelo GLB de forma assíncrona a partir da URL configurada.
   * Retorna a cena raiz do modelo carregado (THREE.Group).
   */
  async load(): Promise<THREE.Group> {
    const gltf = await this.loader.loadAsync(this.url);
    return gltf.scene;
  }

  /**
   * Carrega um modelo GLB a partir de um ArrayBuffer já validado.
   * Útil para pré-visualização de ativos armazenados localmente.
   * Retorna o GLTF completo (inclui scene) para inspeção.
   */
  async parseFromBuffer(buffer: ArrayBuffer, path: string = ''): Promise<THREE.Group> {
    const gltf = await this.loader.parseAsync(buffer, path);
    return gltf.scene;
  }

  /**
   * Carrega um modelo GLB a partir de um ArrayBuffer já validado e devolve o
   * resultado completo do GLTF (cena, animações, skins, acessores, etc.).
   * Destinado à segunda verificação de sanidade (sem animações, sem SkinnedMesh,
   * sem morph targets, contagens reais, etc.) sem quebrar chamadores da Fase 1/2.
   */
  async parseGLTF(buffer: ArrayBuffer, path: string = ''): Promise<GLTF> {
    return this.loader.parseAsync(buffer, path);
  }

  getModelInfo(): ModelInfo {
    return {
      url: this.url,
      sizeBytes: 0,
      loaded: false,
      loadError: null,
    };
  }
}
