// Optional, clearly-labelled sample workspace for first-time exploration.
// It contains plans and notes only — no fabricated history: completion times
// are "now", and no focus sessions are invented.

import { addDays, todayKey } from '../lib/date';
import { uid } from '../lib/id';
import type { AppData, Goal, Note, Project, Task } from './types';

export function buildSampleData(base: AppData): AppData {
  const now = Date.now();
  const today = todayKey();
  const d = (n: number) => addDays(today, n);

  const p1: Project = {
    id: uid('p_'), name: 'Portfolio relaunch', description: 'Redesign and ship the new personal portfolio site.',
    status: 'active', priority: 'high', startDate: d(-3), deadline: d(12), archived: false, createdAt: now, updatedAt: now,
  };
  const p2: Project = {
    id: uid('p_'), name: 'Home office upgrade', description: 'Ergonomics, lighting and cable management.',
    status: 'planning', priority: 'medium', startDate: d(2), deadline: d(30), archived: false, createdAt: now, updatedAt: now,
  };
  const p3: Project = {
    id: uid('p_'), name: 'Learn TypeScript generics', description: 'Work through advanced type patterns with small exercises.',
    status: 'active', priority: 'low', startDate: d(-1), deadline: d(21), archived: false, createdAt: now, updatedAt: now,
  };

  const t = (title: string, o: Partial<Task>): Task => ({
    id: uid('t_'), title, description: '', priority: 'medium', status: 'todo', dueDate: null, projectId: null,
    createdAt: now, updatedAt: now, completedAt: null, ...o,
  });
  const tasks: Task[] = [
    t('Write case study for the analytics project', { projectId: p1.id, priority: 'high', dueDate: today, status: 'in_progress', description: 'Problem, process, outcome. Keep it under 800 words.' }),
    t('Choose typeface pairing', { projectId: p1.id, priority: 'medium', status: 'done', completedAt: now }),
    t('Export hero illustrations', { projectId: p1.id, priority: 'medium', dueDate: d(2) }),
    t('Set up deployment pipeline', { projectId: p1.id, priority: 'high', dueDate: d(5) }),
    t('Measure desk height and monitor distance', { projectId: p2.id, priority: 'low', dueDate: d(3) }),
    t('Compare three desk lamps', { projectId: p2.id, priority: 'medium', dueDate: d(6) }),
    t('Read chapter on conditional types', { projectId: p3.id, priority: 'medium', dueDate: today }),
    t('Solve 5 mapped-type exercises', { projectId: p3.id, priority: 'low', dueDate: d(4) }),
    t('Renew passport', { priority: 'high', dueDate: d(-1), description: 'Book appointment online first.' }),
    t('Call the bank about card replacement', { priority: 'medium', dueDate: today }),
    t('Plan weekend hike route', { priority: 'low', dueDate: d(8) }),
  ];

  const n = (title: string, content: string, tags: string[], pinned = false): Note => ({
    id: uid('n_'), title, content, tags, pinned, createdAt: now, updatedAt: now,
  });
  const notes: Note[] = [
    n('Weekly review template', '# Weekly review\n\n## Wins\n- \n\n## What slipped\n- \n\n## Next week\n- [ ] Top priority\n- [ ] Second priority', ['review', 'template'], true),
    n('Portfolio copy ideas', 'Opening line options:\n- **Design engineer** building calm, fast interfaces.\n- I turn messy data into clear decisions.\n\nTone: confident, concise, human.', ['portfolio', 'writing']),
    n('Reading list', '- Deep Work — Cal Newport\n- The Pragmatic Programmer\n- Refactoring UI\n- `Effective TypeScript`', ['reading']),
  ];

  const g = (title: string, o: Partial<Goal>): Goal => ({
    id: uid('g_'), title, description: '', targetDate: null, target: 10, current: 0, unit: '',
    createdAt: now, updatedAt: now, completedAt: null, log: [], ...o,
  });
  const goals: Goal[] = [
    g('Read 12 books this year', { target: 12, current: 0, unit: 'books', targetDate: d(75), description: 'One book a month, any genre.' }),
    g('Run 100 km', { target: 100, current: 0, unit: 'km', targetDate: d(45) }),
    g('Ship 3 side projects', { target: 3, current: 0, unit: 'projects', targetDate: d(120) }),
  ];

  return {
    ...base,
    projects: [...base.projects, p1, p2, p3],
    tasks: [...base.tasks, ...tasks],
    notes: [...base.notes, ...notes],
    goals: [...base.goals, ...goals],
  };
}
