/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { uid } from '../lib/id';
import { useLang } from '../lib/i18n';

type Tone = 'success' | 'error' | 'info';
interface ToastItem {
  id: string;
  tone: Tone;
  message: string;
  leaving?: boolean;
}

interface ToastApi {
  success: (m: string) => void;
  error: (m: string) => void;
  info: (m: string) => void;
}

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useLang();
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    setItems((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    window.setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 200);
    const tm = timers.current.get(id);
    if (tm) window.clearTimeout(tm);
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (tone: Tone, message: string) => {
      const id = uid();
      setItems((list) => [...list.slice(-3), { id, tone, message }]);
      timers.current.set(id, window.setTimeout(() => dismiss(id), tone === 'error' ? 7000 : 3600));
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push('success', m),
      error: (m) => push('error', m),
      info: (m) => push('info', m),
    }),
    [push],
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="toasts" role="region" aria-label={t('toast.notifications')}>
        <div aria-live="polite" aria-atomic="false">
          {items.map((item) => {
            const Icon = item.tone === 'success' ? CheckCircle2 : item.tone === 'error' ? AlertTriangle : Info;
            return (
              <div key={item.id} className={`toast toast--${item.tone}${item.leaving ? ' is-leaving' : ''}`} role={item.tone === 'error' ? 'alert' : 'status'}>
                <Icon size={16} aria-hidden />
                <span>{item.message}</span>
                <button className="icon-btn icon-btn--sm" onClick={() => dismiss(item.id)} aria-label={t('toast.dismiss')}>
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
