// ─────────────────────────────────────────────────────────────
// ORBIT Desktop Bridge — Tauri v2 window & autostart helpers
// Safe no-ops in web browser and jsdom/Vitest environments.
// ─────────────────────────────────────────────────────────────

import { GLASS_MODES, type GlassMode } from '../data/types';

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Returns the glass modes available in the current runtime.
 * Zero-blur Crystal Glass mode is now available in both Chrome and Windows Desktop.
 */
export function getAvailableGlassModes(): GlassMode[] {
  return GLASS_MODES;
}

/**
 * Resolves the effective runtime glass mode (1:1 parity between Chrome and Windows Desktop).
 */
export function resolveEffectiveGlassMode(mode: GlassMode): GlassMode {
  return mode;
}

async function currentWin() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow();
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  const win = await currentWin();
  await win.minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  const win = await currentWin();
  await win.toggleMaximize();
}

export async function closeWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  const win = await currentWin();
  await win.close();
}

export async function startWindowDrag(): Promise<void> {
  if (!isTauriDesktop()) return;
  const win = await currentWin();
  await win.startDragging();
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    const win = await currentWin();
    return await win.isMaximized();
  } catch {
    return false;
  }
}

export async function subscribeWindowResize(onChange: (maximized: boolean) => void): Promise<() => void> {
  if (!isTauriDesktop()) return () => {};
  try {
    const win = await currentWin();
    const unlisten = await win.onResized(async () => {
      try {
        onChange(await win.isMaximized());
      } catch {
        // ignore transient window close races
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

export async function syncNativeWindowTheme(theme: 'dark' | 'light'): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    const win = await currentWin();
    await win.setTheme(theme);
    await win.setBackgroundColor(theme === 'dark' ? '#08090c' : '#eef0f3');
  } catch {
    // Non-fatal if OS/runtime refuses dynamic tint update
  }
}

/**
 * Always reads the real OS autostart registry state instead of trusting
 * any cached boolean in localStorage or IndexedDB.
 */
export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const { invoke } = await import('@tauri-apps/api/core');
  return Boolean(await invoke<boolean>('autostart_is_enabled'));
}

/**
 * Updates the OS autostart entry and returns the verified state reported
 * back by the operating system.
 */
export async function setAutostartEnabled(next: boolean): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const { invoke } = await import('@tauri-apps/api/core');
  return Boolean(await invoke<boolean>(next ? 'autostart_enable' : 'autostart_disable'));
}
