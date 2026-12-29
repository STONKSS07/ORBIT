// ─────────────────────────────────────────────────────────────
// ORBIT DesktopTitlebar — integrated frameless window chrome
// Renders ONLY inside the Tauri desktop runtime (or forceShow).
// ─────────────────────────────────────────────────────────────

import { useEffect, useState, type MouseEvent } from 'react';
import { OrbitMark } from './OrbitMark';
import { useLang } from '../lib/i18n';
import {
  closeWindow,
  isTauriDesktop,
  isWindowMaximized,
  minimizeWindow,
  startWindowDrag,
  subscribeWindowResize,
  toggleMaximizeWindow,
} from '../lib/desktop';

export function DesktopTitlebar({ forceShow = false }: { forceShow?: boolean }) {
  const { t } = useLang();
  const visible = forceShow || isTauriDesktop();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!visible || !isTauriDesktop()) return;
    let active = true;
    let cleanup: (() => void) | undefined;

    isWindowMaximized().then((state) => {
      if (active) setMaximized(state);
    });

    subscribeWindowResize((state) => {
      if (active) setMaximized(state);
    }).then((unlisten) => {
      if (active) cleanup = unlisten;
      else unlisten();
    });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [visible]);

  if (!visible) return null;

  const onDragMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.detail > 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, [data-no-drag]')) return;
    void startWindowDrag();
  };

  const onDragDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, [data-no-drag]')) return;
    void toggleMaximizeWindow().then(() => isWindowMaximized().then(setMaximized));
  };

  const onMinimize = () => {
    void minimizeWindow();
  };

  const onToggleMaximize = () => {
    void toggleMaximizeWindow().then(() => isWindowMaximized().then(setMaximized));
  };

  const onClose = () => {
    void closeWindow();
  };

  return (
    <div
      className="desktop-titlebar"
      role="region"
      aria-label="ORBIT window controls"
      data-testid="desktop-titlebar"
      onMouseDown={onDragMouseDown}
      onDoubleClick={onDragDoubleClick}
    >
      <div className="desktop-titlebar__brand" data-tauri-drag-region>
        <OrbitMark size={16} animated={false} />
        <span className="desktop-titlebar__title mono">ORBIT</span>
      </div>

      <div className="desktop-titlebar__spacer" data-tauri-drag-region />

      <div className="desktop-titlebar__controls" data-no-drag data-tauri-drag-region="false">
        <button
          type="button"
          className="desktop-titlebar__btn"
          data-testid="win-minimize"
          data-tauri-drag-region="false"
          aria-label={t('window.minimize')}
          title={t('window.minimize')}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onMinimize}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <line x1="1" y1="5" x2="9" y2="5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          </svg>
        </button>

        <button
          type="button"
          className="desktop-titlebar__btn"
          data-testid="win-maximize"
          data-tauri-drag-region="false"
          aria-label={maximized ? t('window.restore') : t('window.maximize')}
          title={maximized ? t('window.restore') : t('window.maximize')}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onToggleMaximize}
        >
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="M3 2.5V1.5H8.5V7H7.5" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="1.5" y="3" width="5.5" height="5.5" rx="0.6" stroke="currentColor" strokeWidth="1.05" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <rect x="1.5" y="1.5" width="7" height="7" rx="0.8" stroke="currentColor" strokeWidth="1.05" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="desktop-titlebar__btn desktop-titlebar__btn--close"
          data-testid="win-close"
          data-tauri-drag-region="false"
          aria-label={t('window.close')}
          title={t('window.close')}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onClose}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <line x1="1.6" y1="1.6" x2="8.4" y2="8.4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="8.4" y1="1.6" x2="1.6" y2="8.4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
