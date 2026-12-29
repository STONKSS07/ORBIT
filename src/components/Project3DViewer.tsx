/**
 * Project 3D miniature viewer component.
 *
 * Lazy-loads the Three.js-backed viewer module only when a project carries a
 * valid modelAssetId (or a candidate buffer for the editor preview). Three.js
 * is never statically imported here, so it is not part of the main application
 * entry chunk and is not loaded during startup, the project list, Overview, or
 * a project detail without a model.
 *
 * The canvas is mounted as soon as there is a model to render (hasModel), so
 * viewer initialisation never waits on `status === 'ready'`. Loading and error
 * states are rendered as overlays next to the canvas.
 *
 * Only the detail viewer (detail=true) registers itself with UIContext so the
 * editor can suspend it. The editor preview (detail=false, default) never
 * registers as the detail viewer.
 *
 * Ciclo de vida:
 * - O efeito de inicialização depende apenas da identidade do modelo, do
 *   buffer e do estado global `enabled`. Mudanças nas restantes definições
 *   gráficas são aplicadas via `applyGraphicsSettings` sem recriar o renderer
 *   nem descodificar o GLB novamente.
 * - As definições mais recentes são lidas através de refs estáveis, evitando
 *   closures obsoletos.
 * - O canvas nunca é removido manualmente do DOM pelo viewer; o React é o
 *   dono do elemento.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../data/store';
import { useUI } from '../components/UIContext';
import { useLang } from '../lib/i18n';
import { useReducedMotion } from '../lib/motion';
import { cx } from '../lib/id';
import type { ViewerApi } from '../graphics3d/viewer';

const CANVAS_STYLE: CSSProperties = {
  width: '100%',
  height: '100%',
  display: 'block',
  background: '#0b0d10',
  borderRadius: '8px',
  border: '1px solid rgba(255, 255, 255, 0.06)',
};

interface Project3DViewerProps {
  modelAssetId: string | null | undefined;
  /** Candidate buffer for editor preview (takes precedence over assetId). */
  buffer?: ArrayBuffer | null;
  /** When true, this instance registers itself as the detail viewer with
   * UIContext (used by ProjectDetail). Editor preview instances must not
   * register as the detail viewer. Defaults to false. */
  detail?: boolean;
  /** Fundo WebGL transparente (sem cor de cena, clear alpha 0). Apenas para
   * o visualizador grande do ProjectDetail. Default: false. */
  transparent?: boolean;
  /** Multiplicador da distância de câmara no enquadramento automático.
   * Padrão 1.5 (comportamento existente). Valores menores aproximam a câmara. */
  cameraDistance?: number;
  /** Iluminação de estúdio PBR (apenas para o visualizador hero do ProjectDetail).
   * Default: false. Não ativar no 3D Asset Lab nem no preview do editor. */
  studioLighting?: boolean;
  /** Brilho individual do modelo (50-200). Default: 100. */
  modelBrightness?: number;
  /** Classe CSS adicional aplicada ao contentor (útil para o visualizador
   * de detalhe do ProjectDetail). */
  className?: string;
}

export function Project3DViewer({
  modelAssetId,
  buffer,
  detail = false,
  transparent = false,
  cameraDistance = 1.5,
  studioLighting = false,
  modelBrightness = 100,
  className,
}: Project3DViewerProps) {
  const { data } = useStore();
  const { registerDetailViewer } = useUI();
  const { t } = useLang();
  const reduced = useReducedMotion();
  const gfx = data.settings.graphics3dEnabled ?? true;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<
    'idle' | 'loading' | 'ready' | 'webgl-unavailable' | 'error' | 'disposed'
  >('idle');
  const viewerRef = useRef<ViewerApi | null>(null);
  /** Current viewer API (suspend/resume), kept in a ref so registration uses
   * a stable callback and never depends on the whole UI context object. */
  const apiRef = useRef<{ suspend: () => void; resume: () => void } | null>(null);
  /** Refs estáveis para as definições gráficas mais recentes. Evitam closures
   * obsoletos nos efeitos e permitem aplicar mudanças sem reinicializar. */
  const settingsRef = useRef({
    autoRotate: data.settings.graphics3dAutoRotate ?? true,
    quality: data.settings.graphics3dQuality ?? 'auto',
    suspendOffscreen: data.settings.graphics3dSuspendOffscreen ?? true,
    adaptiveLimits: data.settings.graphics3dAdaptiveLimits ?? true,
    reducedMotion: reduced || data.settings.motion === 'reduce',
    enabled: gfx,
    transparent,
    cameraDistance,
    studioLighting,
    modelBrightness,
  });

  // Manter as refs atualizadas a cada render (não dispara efeitos).
  settingsRef.current = {
    autoRotate: data.settings.graphics3dAutoRotate ?? true,
    quality: data.settings.graphics3dQuality ?? 'auto',
    suspendOffscreen: data.settings.graphics3dSuspendOffscreen ?? true,
    adaptiveLimits: data.settings.graphics3dAdaptiveLimits ?? true,
    reducedMotion: reduced || data.settings.motion === 'reduce',
    enabled: gfx,
    transparent,
    cameraDistance,
    studioLighting,
    modelBrightness,
  };

  const hasModel = !!buffer || !!modelAssetId;

  // Keep the current API in sync with the viewer instance (stable identity).
  useEffect(() => {
    apiRef.current = {
      suspend: () => viewerRef.current?.suspend(),
      resume: () => viewerRef.current?.resume(),
    };
  });

  // Register only the detail viewer. The editor preview never registers.
  useEffect(() => {
    if (!detail) return;
    const api = apiRef.current;
    if (!api) return;
    registerDetailViewer(api);
    return () => {
      registerDetailViewer(null);
    };
  }, [detail, registerDetailViewer]);

  // Initialise the viewer on the already-mounted canvas. Depende apenas da
  // identidade do modelo, do buffer e do estado global `enabled`. Mudanças nas
  // restantes definições gráficas são aplicadas pelo efeito abaixo sem
  // recriar o renderer nem descodificar o GLB.
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const load = async () => {
      if (!settingsRef.current.enabled) return;
      try {
        const mod = await import('../graphics3d/viewer');
        if (cancelled) return;
        const viewer = new mod.Project3DViewer({
          canvas,
          onStatus: setStatus,
          enabled: settingsRef.current.enabled,
          autoRotate: settingsRef.current.autoRotate,
          quality: settingsRef.current.quality,
          suspendOffscreen: settingsRef.current.suspendOffscreen,
          adaptiveLimits: settingsRef.current.adaptiveLimits,
          reducedMotion: settingsRef.current.reducedMotion,
          transparent: settingsRef.current.transparent,
          cameraDistance: settingsRef.current.cameraDistance,
          studioLighting: settingsRef.current.studioLighting,
          modelBrightness: settingsRef.current.modelBrightness,
        });
        viewerRef.current = viewer;
        if (buffer) {
          await viewer.loadFromBuffer(buffer);
        } else if (modelAssetId) {
          await viewer.loadModel(modelAssetId);
        } else {
          setStatus('idle');
        }
      } catch {
        if (!cancelled) setStatus('error');
      }
    };

    if (hasModel) {
      load();
    } else {
      setStatus('idle');
    }

    return () => {
      cancelled = true;
      viewerRef.current?.dispose();
      viewerRef.current = null;
    };
    }, [buffer, modelAssetId, hasModel, settingsRef.current.enabled]);

  // Aplica alterações de configuração gráfica ao viewer já aberto sem
  // recarregar nem descodificar o GLB novamente.
  useEffect(() => {
    const s = settingsRef.current;
    viewerRef.current?.applyGraphicsSettings({
      autoRotate: s.autoRotate,
      quality: s.quality,
      suspendOffscreen: s.suspendOffscreen,
      adaptiveLimits: s.adaptiveLimits,
    });
  }, [
    settingsRef.current.autoRotate,
    settingsRef.current.quality,
    settingsRef.current.suspendOffscreen,
    settingsRef.current.adaptiveLimits,
  ]);

  // Aplica movimento reduzido como operação própria, sem recarregar o GLB.
  useEffect(() => {
    const s = settingsRef.current;
    viewerRef.current?.setReducedMotion(s.reducedMotion);
  }, [settingsRef.current.reducedMotion]);

  // Aplica o brilho do modelo sem recarregar o GLB nem recriar o contexto WebGL.
  useEffect(() => {
    const s = settingsRef.current;
    viewerRef.current?.setModelBrightness(s.modelBrightness);
  }, [settingsRef.current.modelBrightness]);

  if (!hasModel) return null;

  // Recursos 3D desativados: mostra indicação traduzida e nunca carrega o
  // módulo Three.js nem cria contexto WebGL.
  if (!gfx) {
    return (
      <div className="project-3d-viewer" style={{ ...CONTAINER_STYLE, position: 'relative' }}>
        <div className="project-3d-viewer__fallback" style={FALLBACK_STYLE}>
          {t('projects.model.viewerDisabled')}
        </div>
      </div>
    );
  }

  const isLoading = status === 'loading';
  const isError = status === 'error' || status === 'webgl-unavailable';

  return (
    <div
      ref={containerRef}
      className={cx('project-3d-viewer', isError && 'project-3d-viewer--fallback', className)}
      style={{
        ...(detail ? {} : CONTAINER_STYLE),
        position: 'relative',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          ...CANVAS_STYLE,
          ...(transparent ? { background: 'transparent', border: 'none', borderRadius: 0 } : {}),
        }}
        aria-label={t('projects.model.current')}
      />
      {isLoading && (
        <div className="project-3d-viewer__loading" style={LOADING_STYLE}>
          {t('forms.project.model.validating')}
        </div>
      )}
      {isError && (
        <div className="project-3d-viewer__fallback" style={FALLBACK_STYLE}>
          {status === 'webgl-unavailable' ? t('projects.model.webgl') : t('projects.model.missing')}
        </div>
      )}
    </div>
  );
}

const CONTAINER_STYLE: CSSProperties = {
  width: '260px',
  height: '190px',
  flexShrink: 0,
};

const FALLBACK_STYLE: CSSProperties = {
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: '#0b0d10',
  border: '1px solid rgba(255, 255, 255, 0.06)',
  borderRadius: '8px',
  color: '#626c7a',
  fontSize: '12px',
  textAlign: 'center',
  padding: '8px',
};

const LOADING_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'rgba(11, 13, 16, 0.7)',
  borderRadius: '8px',
  color: '#9aa3b2',
  fontSize: '12px',
  textAlign: 'center',
  padding: '8px',
  pointerEvents: 'none',
};
