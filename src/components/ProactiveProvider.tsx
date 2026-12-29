// ─────────────────────────────────────────────────────────────
// ORBIT Proactive Core — Provider Component
// Initializes and manages the proactive core lifecycle.
// Carregamento sob demanda: os módulos proativos só são importados
// dinamicamente quando o perfil não é Essential.
// ─────────────────────────────────────────────────────────────

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../data/store';
import { hasProfileCapability } from '../intelligence/capabilities';
import { useLang } from '../lib/i18n';
import { sendDesktopNotification } from '../lib/notifications';

// The proactive core is loaded dynamically to avoid bundling it
// for Essential profile users.
type ProactiveCoreModule = {
  proactiveCore: {
    initialize: (data: unknown) => Promise<void>;
    updateData: (data: unknown) => Promise<void>;
    getStatus: () => { initialized: boolean; profile: string | null; notificationCount: number };
    shutdown: () => void;
  };
  proactiveManager: typeof import('../intelligence/proactive').proactiveManager;
  resolveNotificationCopy: typeof import('../intelligence/proactive').resolveNotificationCopy;
  ProactiveCore: typeof import('../intelligence/proactive').ProactiveCore;
};

let proactiveCoreModule: ProactiveCoreModule | null = null;
let proactiveCoreLoading = false;
let proactiveCoreLoadPromise: Promise<ProactiveCoreModule> | null = null;

async function loadProactiveCore(): Promise<ProactiveCoreModule> {
  const existing = proactiveCoreModule;
  if (existing) return existing as unknown as ProactiveCoreModule;
  if (proactiveCoreLoading) return proactiveCoreLoadPromise as Promise<ProactiveCoreModule>;
  proactiveCoreLoading = true;
  proactiveCoreLoadPromise = import('../intelligence/proactive').then((mod) => {
    proactiveCoreModule = mod as ProactiveCoreModule;
    proactiveCoreLoading = false;
    return proactiveCoreModule as ProactiveCoreModule;
  });
  return proactiveCoreLoadPromise as Promise<ProactiveCoreModule>;
}

export function ProactiveProvider({ children }: { children: ReactNode }) {
  const { data, ready } = useStore();
  const { t } = useLang();
  const [coreLoaded, setCoreLoaded] = useState(false);
  const desktopEnabledRef = useRef(data.settings.desktopNotifications);
  const tRef = useRef(t);
  const dispatchedIdsRef = useRef<Set<string>>(new Set());
  const seededRef = useRef(false);

  useEffect(() => {
    desktopEnabledRef.current = data.settings.desktopNotifications;
  }, [data.settings.desktopNotifications]);

  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Initialize proactive core when data is ready (only for non-Essential)
  useEffect(() => {
    if (!ready) return;
    if (!hasProfileCapability(data.settings.profile, 'proactiveNotifications')) return;

    let cancelled = false;
    (async () => {
      const mod = await loadProactiveCore();
      if (cancelled) return;
      setCoreLoaded(true);
      await mod.proactiveCore.initialize(data).catch(console.error);
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, data, data.settings.profile]);

  // Forward newly created active proactive alerts to the unified OS notification adapter
  useEffect(() => {
    if (!ready || !coreLoaded || !proactiveCoreModule) return;
    const mod = proactiveCoreModule;

    // Seed existing alerts once so app startup does not spam old backlog notifications.
    if (!seededRef.current) {
      for (const existing of mod.proactiveManager.getNotifications()) {
        dispatchedIdsRef.current.add(existing.id);
      }
      seededRef.current = true;
    }

    const unsubscribe = mod.proactiveManager.subscribe((notifications) => {
      if (!desktopEnabledRef.current) {
        // Record IDs even while disabled so re-enabling doesn't burst old alerts.
        for (const n of notifications) dispatchedIdsRef.current.add(n.id);
        return;
      }
      for (const n of notifications) {
        if (n.state !== 'active' || dispatchedIdsRef.current.has(n.id)) continue;
        dispatchedIdsRef.current.add(n.id);
        const copy = mod.resolveNotificationCopy(n, tRef.current);
        void sendDesktopNotification({
          title: copy.title,
          body: copy.description,
          tag: n.id,
        });
      }
    });

    return () => {
      unsubscribe();
    };
  }, [ready, coreLoaded]);

  // Update core when data changes
  useEffect(() => {
    if (!ready || !coreLoaded || !proactiveCoreModule) return;

    // Always forward profile changes: ProactiveCore enforces the policy and
    // shuts down timers/subscriptions when the user switches to Essential.
    void proactiveCoreModule.proactiveCore.updateData(data).catch(console.error);
  }, [data, ready, coreLoaded]);

  return <>{children}</>;
}
