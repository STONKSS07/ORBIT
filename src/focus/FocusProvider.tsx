/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../data/store';
import { kvGet, kvSet } from '../data/db';
import { type FocusMode } from '../data/types';
import { formatClock } from '../lib/date';
import * as E from './engine';
import { playChime, unlockAudio } from './sound';
import { sendDesktopNotification } from '../lib/notifications';
import { useToast } from '../components/Toast';
import { useLang } from '../lib/i18n';

const LS_KEY = 'orbit:timer';
const IDB_KEY = 'focus-timer';

function load(): E.TimerState {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (E.isTimerState(s)) return s;
    }
  } catch {
    /* ignore */
  }
  return E.initialTimer();
}

async function loadFromIdb(): Promise<E.TimerState | null> {
  try {
    const stored = await kvGet<E.TimerState>(IDB_KEY);
    if (stored && E.isTimerState(stored)) return stored;
  } catch {
    /* ignore */
  }
  return null;
}

async function saveToIdb(state: E.TimerState): Promise<void> {
  try {
    await kvSet(IDB_KEY, state);
  } catch {
    /* ignore */
  }
}

interface FocusValue {
  state: E.TimerState;
  remainingMs: number;
  totalMs: number;
  start: () => void;
  pause: () => void;
  reset: () => void;
  skip: () => void;
  setMode: (m: FocusMode) => void;
  setTask: (id: string | null) => void;
}

const FocusContext = createContext<FocusValue | null>(null);

export function FocusProvider({ children }: { children: ReactNode }) {
  const { actions, data, ready } = useStore();
  const { t } = useLang();
  const toast = useToast();
  const [state, setState] = useState<E.TimerState>(E.initialTimer);
  const [now, setNow] = useState(() => Date.now());
  const settingsRef = useRef(data.settings);
  settingsRef.current = data.settings;
  const stateRef = useRef(state);
  stateRef.current = state;
  
  // Provide t for use in useEffect
  const tRef = useRef(t);
  tRef.current = t;

  // Load timer state: IndexedDB first (more robust across WebView2 sessions), then localStorage.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const idbState = await loadFromIdb();
      if (cancelled) return;
      if (idbState) {
        setState(idbState);
      } else {
        setState(load());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist timer so it survives refreshes; also lets other tabs follow along.
  useEffect(() => {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
    void saveToIdb(state);
  }, [state]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== LS_KEY || !e.newValue) return;
      try {
        const s = JSON.parse(e.newValue);
        if (E.isTimerState(s)) setState(s);
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const finish = useCallback(
    (at: number) => {
      const s = stateRef.current;
      if (!E.isFinished(s, at)) return;
      const { session, next } = E.complete(s, at);
      actions.recordFocus(session);
      const settings = settingsRef.current;
      let upcoming = next;
      if (s.mode === 'focus' && settings.autoStartBreaks) upcoming = E.start(next, Date.now());
      stateRef.current = upcoming;
      setState(upcoming);
      // Only alert for sessions that ended "now", not ones that finished while the page was closed.
      const fresh = Date.now() - session.completedAt < 5000;
      if (fresh) {
        if (settings.sound) playChime();
        const msg = s.mode === 'focus' ? t('focus.sessionComplete') : t('focus.breakOver');
        if (settings.desktopNotifications && (document.visibilityState !== 'visible' || !document.hasFocus())) {
          void sendDesktopNotification({ title: 'ORBIT', body: msg, tag: 'orbit-focus' });
        }
        toast.success(msg);
      } else if (s.mode === 'focus') {
        toast.info(t('focus.unfinishedSessionNotRecorded'));
      }
    },
    [actions, toast, t],
  );

  // Tick only while running. The interval just re-renders; time comes from endsAt.
  useEffect(() => {
    if (!ready || state.status !== 'running') return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (E.isFinished(stateRef.current, t)) finish(t);
    };
    tick();
    const id = window.setInterval(tick, 250);
    const onVis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, [ready, state.status, finish]);

  const remainingMs = E.remaining(state, now);
  const totalMs = E.FOCUS_TOTAL[state.mode];

  // Reflect running timer in the tab title.
  useEffect(() => {
    const base = 'ORBIT — Personal Command Center';
    if (state.status === 'idle') document.title = base;
    else document.title = `${state.status === 'paused' ? '❚❚ ' : ''}${formatClock(remainingMs)} · ${tRef.current(`labels.focusMode.${state.mode}`)} — ORBIT`;
  }, [remainingMs, state.status, state.mode]);
  useEffect(() => () => void (document.title = 'ORBIT — Personal Command Center'), []);

  const value = useMemo<FocusValue>(
    () => ({
      state,
      remainingMs,
      totalMs,
      start: () => {
        unlockAudio(); // user gesture → allowed to create audio context
        const t = Date.now();
        setNow(t);
        setState((s) => E.start(s, t));
      },
      pause: () => setState((s) => E.pause(s, Date.now())),
      reset: () => setState((s) => E.reset(s)),
      skip: () => setState((s) => E.skip(s)),
      setMode: (m) => setState((s) => E.switchMode(s, m)),
      setTask: (id) => setState((s) => ({ ...s, taskId: id })),
    }),
    [state, remainingMs, totalMs],
  );

  return <FocusContext.Provider value={value}>{children}</FocusContext.Provider>;
}

export function useFocus() {
  const ctx = useContext(FocusContext);
  if (!ctx) throw new Error('useFocus must be used inside <FocusProvider>');
  return ctx;
}
