import { useEffect, useState } from 'react';

export type Section = 'overview' | 'tasks' | 'projects' | 'notes' | 'goals' | 'focus' | 'insights' | 'intelligence' | 'settings';
export const SECTIONS: Section[] = ['overview', 'tasks', 'projects', 'notes', 'goals', 'focus', 'insights', 'intelligence', 'settings'];

export interface Route {
  section: Section;
  /** Optional sub-path, e.g. a project id or note id. */
  param: string | null;
}

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const section = (SECTIONS as string[]).includes(parts[0]) ? (parts[0] as Section) : 'overview';
  return { section, param: parts[1] ? decodeURIComponent(parts[1]) : null };
}

export function navigate(section: Section, param?: string | null) {
  const next = `#/${section}${param ? `/${encodeURIComponent(param)}` : ''}`;
  if (window.location.hash !== next) window.location.hash = next;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
