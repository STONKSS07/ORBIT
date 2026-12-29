// ─────────────────────────────────────────────────────────────
// ORBIT Unified Desktop Notifications Adapter
// Strictly separated by runtime:
// - Tauri Windows native: WinRT toast notifications via Rust IPC
//   (NEVER calls browser Notification.requestPermission()).
// - Chrome / Web browser: standard Web Notification API.
// ─────────────────────────────────────────────────────────────

import { isTauriDesktop } from './desktop';

export type NativeNotificationReason =
  | 'enabled'
  | 'disabled_system'
  | 'disabled_app'
  | 'disabled_policy'
  | 'disabled_manifest'
  | 'unavailable';

export interface NotificationPermissionStatus {
  state: 'granted' | 'default' | 'denied' | 'unsupported';
  runtime: 'desktop' | 'web';
  reason?: NativeNotificationReason;
}

export interface DesktopNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  silent?: boolean;
}

interface RawNativeStatus {
  state?: string;
  reason?: string;
}

interface RawNativeSendResult {
  sent?: boolean;
  status?: RawNativeStatus;
}

function normalizeNativeStatus(raw: RawNativeStatus | null | undefined): NotificationPermissionStatus {
  const state =
    raw?.state === 'granted' || raw?.state === 'denied' || raw?.state === 'unsupported'
      ? raw.state
      : 'denied';
  const validReasons: NativeNotificationReason[] = [
    'enabled',
    'disabled_system',
    'disabled_app',
    'disabled_policy',
    'disabled_manifest',
    'unavailable',
  ];
  const reason = validReasons.includes(raw?.reason as NativeNotificationReason)
    ? (raw!.reason as NativeNotificationReason)
    : 'unavailable';
  return { state, runtime: 'desktop', reason };
}

function webNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isDesktopNotificationSupported(): boolean {
  return isTauriDesktop() || webNotificationSupported();
}

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  if (isTauriDesktop()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const res = await invoke<RawNativeStatus>('notification_get_status');
      return normalizeNativeStatus(res);
    } catch {
      return { state: 'denied', runtime: 'desktop', reason: 'unavailable' };
    }
  }
  if (!webNotificationSupported()) {
    return { state: 'unsupported', runtime: 'web' };
  }
  return { state: Notification.permission, runtime: 'web' };
}

export async function requestNotificationPermission(): Promise<NotificationPermissionStatus> {
  if (isTauriDesktop()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const res = await invoke<RawNativeStatus>('notification_request_permission');
      return normalizeNativeStatus(res);
    } catch {
      return { state: 'denied', runtime: 'desktop', reason: 'unavailable' };
    }
  }
  if (!webNotificationSupported()) {
    return { state: 'unsupported', runtime: 'web' };
  }
  try {
    const result =
      Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
    return { state: result, runtime: 'web' };
  } catch {
    return { state: 'denied', runtime: 'web' };
  }
}

export async function sendDesktopNotification(payload: DesktopNotificationPayload): Promise<boolean> {
  const title = payload.title?.trim() ?? '';
  const body = payload.body?.trim() ?? '';
  if (!title && !body) return false;

  if (isTauriDesktop()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const res = await invoke<RawNativeSendResult>('notification_send', {
        request: {
          title,
          body,
          tag: payload.tag ?? null,
          silent: payload.silent ?? false,
        },
      });
      return Boolean(res?.sent);
    } catch {
      return false;
    }
  }

  if (!webNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }
  try {
    new Notification(title, {
      body,
      tag: payload.tag ?? 'orbit-notification',
      icon: '/orbit-mark.svg',
      silent: payload.silent,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Maps a permission status to the appropriate localized i18n key.
 * Guarantees Windows native runtime NEVER shows browser/website messages.
 */
export function getNotificationErrorKey(status: NotificationPermissionStatus): string {
  if (status.runtime === 'desktop') {
    switch (status.reason) {
      case 'disabled_system':
        return 'settings.desktopNotificationsWindowsDisabledSystem';
      case 'disabled_app':
        return 'settings.desktopNotificationsWindowsDisabledApp';
      case 'disabled_policy':
      case 'disabled_manifest':
        return 'settings.desktopNotificationsWindowsDisabledPolicy';
      default:
        return 'settings.desktopNotificationsWindowsUnavailable';
    }
  }
  if (status.state === 'unsupported') {
    return 'focus.desktopNotificationsUnsupported';
  }
  return 'focus.notificationPermissionDenied';
}
