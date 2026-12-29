import { CheckSquare, FolderKanban, Gauge, Lightbulb, LineChart, NotebookPen, SlidersHorizontal, Target, Timer, type LucideIcon } from 'lucide-react';
import type { Section } from '../lib/router';
import { hasProfileCapability, type OrbitProfile } from '../intelligence/capabilities';

export interface NavItem {
  section: Section;
  labelKey: string;
  icon: LucideIcon;
  code: string;
  /** Key used after "g" for keyboard navigation. */
  key: string;
  descriptionKey: string;
}

export const NAV: NavItem[] = [
  { section: 'overview', labelKey: 'nav.overview', icon: Gauge, code: '01', key: 'o', descriptionKey: 'nav.desc.overview' },
  { section: 'tasks', labelKey: 'nav.tasks', icon: CheckSquare, code: '02', key: 't', descriptionKey: 'nav.desc.tasks' },
  { section: 'projects', labelKey: 'nav.projects', icon: FolderKanban, code: '03', key: 'p', descriptionKey: 'nav.desc.projects' },
  { section: 'notes', labelKey: 'nav.notes', icon: NotebookPen, code: '04', key: 'n', descriptionKey: 'nav.desc.notes' },
  { section: 'goals', labelKey: 'nav.goals', icon: Target, code: '05', key: 'g', descriptionKey: 'nav.desc.goals' },
  { section: 'focus', labelKey: 'nav.focus', icon: Timer, code: '06', key: 'f', descriptionKey: 'nav.desc.focus' },
  { section: 'insights', labelKey: 'nav.insights', icon: LineChart, code: '07', key: 'i', descriptionKey: 'nav.desc.insights' },
  { section: 'intelligence', labelKey: 'nav.intelligence', icon: Lightbulb, code: '08', key: 'l', descriptionKey: 'nav.desc.intelligence' },
  { section: 'settings', labelKey: 'nav.settings', icon: SlidersHorizontal, code: '09', key: 's', descriptionKey: 'nav.desc.settings' },
];

export const navFor = (s: Section) => NAV.find((n) => n.section === s)!;

/** Return navigation items visible for the given operating profile. */
export function getVisibleNav(profile: OrbitProfile): NavItem[] {
  return NAV.filter(
    (n) => n.section !== 'intelligence' || hasProfileCapability(profile, 'intelligenceTab'),
  );
}
