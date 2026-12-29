// ─────────────────────────────────────────────────────────────
// ORBIT WallpaperProvider — single static global wallpaper layer
// Revokes previous ObjectURLs immediately on change/clear/unmount
// and keeps `document.documentElement.dataset.wallpaper = 'active'`
// synced so Liquid Glass ambient lights hide automatically.
// ─────────────────────────────────────────────────────────────

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { isTauriDesktop } from '../lib/desktop';
import {
  WALLPAPER_UPDATED_EVENT,
  clampWallpaperPos,
  clearDesktopWallpaper,
  getDesktopWallpaperMeta,
  normalizeWallpaperError,
  pickDesktopWallpaper,
  readDesktopWallpaperBlob,
  setDesktopWallpaperPosition,
  validateWallpaperBytes,
  verifyImageDecodable,
  type WallpaperErrorCode,
  type WallpaperMeta,
} from '../lib/wallpaper';

interface WallpaperContextValue {
  meta: WallpaperMeta | null;
  url: string | null;
  busy: boolean;
  error: WallpaperErrorCode | null;
  isDesktop: boolean;
  chooseDesktopWallpaper: () => Promise<'applied' | 'cancelled' | 'error'>;
  chooseBrowserFile: (file: File) => Promise<'applied' | 'error'>;
  updatePosition: (x: number, y: number) => Promise<void>;
  resetWallpaper: () => Promise<boolean>;
  reloadDesktopWallpaper: () => Promise<void>;
  clearError: () => void;
}

const WallpaperContext = createContext<WallpaperContextValue | null>(null);

export function WallpaperProvider({ children }: { children: ReactNode }) {
  const isDesktop = isTauriDesktop();
  const [meta, setMeta] = useState<WallpaperMeta | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<WallpaperErrorCode | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const positionTimerRef = useRef<number | null>(null);

  const replaceObjectUrl = useCallback((nextUrl: string | null) => {
    const prev = activeUrlRef.current;
    activeUrlRef.current = nextUrl;
    setUrl(nextUrl);
    if (prev && prev !== nextUrl) {
      URL.revokeObjectURL(prev);
    }
  }, []);

  // Sync `data-wallpaper="active"` strictly when an image URL is loaded and ready.
  useEffect(() => {
    const root = document.documentElement;
    if (url) {
      root.dataset.wallpaper = 'active';
    } else {
      delete root.dataset.wallpaper;
    }
  }, [url]);

  // Clean up active ObjectURL & pending position timer on unmount.
  useEffect(() => {
    return () => {
      if (positionTimerRef.current !== null) {
        window.clearTimeout(positionTimerRef.current);
      }
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
      delete document.documentElement.dataset.wallpaper;
    };
  }, []);

  const reloadDesktopWallpaper = useCallback(async () => {
    if (!isDesktop) return;
    try {
      const nextMeta = await getDesktopWallpaperMeta();
      if (!nextMeta) {
        setMeta(null);
        replaceObjectUrl(null);
        return;
      }
      const blob = await readDesktopWallpaperBlob(nextMeta.mime);
      if (!blob) {
        setMeta(null);
        replaceObjectUrl(null);
        return;
      }
      const nextUrl = URL.createObjectURL(blob);
      setMeta(nextMeta);
      replaceObjectUrl(nextUrl);
      setError(null);
    } catch {
      // Keep previous wallpaper state intact if reload fails transiently.
    }
  }, [isDesktop, replaceObjectUrl]);

  useEffect(() => {
    if (!isDesktop) return;
    void reloadDesktopWallpaper();
    const onUpdated = () => {
      void reloadDesktopWallpaper();
    };
    window.addEventListener(WALLPAPER_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(WALLPAPER_UPDATED_EVENT, onUpdated);
    };
  }, [isDesktop, reloadDesktopWallpaper]);

  const chooseDesktopWallpaper = useCallback(async (): Promise<'applied' | 'cancelled' | 'error'> => {
    if (!isDesktop) return 'cancelled';
    setBusy(true);
    setError(null);
    try {
      const picked = await pickDesktopWallpaper();
      if (!picked) return 'cancelled';
      const blob = await readDesktopWallpaperBlob(picked.mime);
      if (!blob) {
        setError('SAVE_FAILED');
        return 'error';
      }
      const nextUrl = URL.createObjectURL(blob);
      setMeta(picked);
      replaceObjectUrl(nextUrl);
      return 'applied';
    } catch (err) {
      setError(normalizeWallpaperError(err));
      return 'error';
    } finally {
      setBusy(false);
    }
  }, [isDesktop, replaceObjectUrl]);

  const chooseBrowserFile = useCallback(async (file: File): Promise<'applied' | 'error'> => {
    setBusy(true);
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const detected = validateWallpaperBytes(bytes);
      const blob = new Blob([bytes], { type: detected.mime });
      const decoded = await verifyImageDecodable(blob);
      const nextUrl = URL.createObjectURL(blob);
      const nextMeta: WallpaperMeta = {
        filename: file.name || `wallpaper.${detected.ext}`,
        storedName: `current.${detected.ext}`,
        mime: detected.mime,
        size: bytes.byteLength,
        width: decoded.width || detected.width,
        height: decoded.height || detected.height,
        sha256: '',
        positionX: 50,
        positionY: 50,
        updatedAt: Date.now(),
      };
      setMeta(nextMeta);
      replaceObjectUrl(nextUrl);
      return 'applied';
    } catch (err) {
      // Preserve previous wallpaper untouched on any validation or decode failure.
      setError(normalizeWallpaperError(err));
      return 'error';
    } finally {
      setBusy(false);
    }
  }, [replaceObjectUrl]);

  const updatePosition = useCallback(async (x: number, y: number) => {
    const px = clampWallpaperPos(x);
    const py = clampWallpaperPos(y);
    setMeta((prev) => (prev ? { ...prev, positionX: px, positionY: py, updatedAt: Date.now() } : prev));
    if (!isDesktop) return;
    if (positionTimerRef.current !== null) {
      window.clearTimeout(positionTimerRef.current);
    }
    positionTimerRef.current = window.setTimeout(() => {
      positionTimerRef.current = null;
      void setDesktopWallpaperPosition(px, py).catch(() => {
        // Keep UI responsive; next successful change will persist.
      });
    }, 180);
  }, [isDesktop]);

  const resetWallpaper = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      if (isDesktop) {
        await clearDesktopWallpaper();
      }
      setMeta(null);
      replaceObjectUrl(null);
      return true;
    } catch (err) {
      setError(normalizeWallpaperError(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, [isDesktop, replaceObjectUrl]);

  const clearError = useCallback(() => setError(null), []);

  return (
    <WallpaperContext.Provider
      value={{
        meta,
        url,
        busy,
        error,
        isDesktop,
        chooseDesktopWallpaper,
        chooseBrowserFile,
        updatePosition,
        resetWallpaper,
        reloadDesktopWallpaper,
        clearError,
      }}
    >
      {url && (
        <div className="app-wallpaper" data-testid="app-wallpaper" aria-hidden="true">
          <img
            className="app-wallpaper__img"
            src={url}
            alt=""
            decoding="async"
            draggable={false}
            style={{
              objectPosition: `${meta?.positionX ?? 50}% ${meta?.positionY ?? 50}%`,
            }}
          />
        </div>
      )}
      {children}
    </WallpaperContext.Provider>
  );
}

export function useWallpaper(): WallpaperContextValue {
  const ctx = useContext(WallpaperContext);
  if (!ctx) throw new Error('useWallpaper must be used inside WallpaperProvider');
  return ctx;
}
