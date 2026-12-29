import { useEffect, useState } from 'react';
import { useStore } from '../data/store';

const query = '(prefers-reduced-motion: reduce)';

/** Resolves the user's motion preference: explicit setting wins, otherwise follow the OS. */
export function useReducedMotion(): boolean {
  const { data } = useStore();
  const [system, setSystem] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setSystem(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const m = data.settings.motion;
  return m === 'reduce' || (m === 'system' && system);
}
