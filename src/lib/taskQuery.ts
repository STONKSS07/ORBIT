import { addDays, todayKey } from './date';
import { isDone, PRIORITY_WEIGHT, sortByPriorityThenDue } from '../data/selectors';
import type { Task } from '../data/types';

export type StatusFilter = 'all' | 'open' | 'in_progress' | 'done';
export type DateFilter = 'any' | 'overdue' | 'today' | 'week' | 'none';
export type SortKey = 'smart' | 'due' | 'priority' | 'created' | 'title';

export interface Filters {
  q: string;
  status: StatusFilter;
  priority: 'all' | Task['priority'];
  project: 'all' | 'none' | string;
  date: DateFilter;
  sort: SortKey;
  view: 'list' | 'board';
}

export function filterTasks(tasks: Task[], f: Filters, today = todayKey()): Task[] {
  const q = f.q.trim().toLowerCase();
  const week = addDays(today, 7);
  return tasks.filter((t) => {
    if (q && !t.title.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) return false;
    if (f.status === 'open' && isDone(t)) return false;
    if (f.status === 'in_progress' && t.status !== 'in_progress') return false;
    if (f.status === 'done' && !isDone(t)) return false;
    if (f.priority !== 'all' && t.priority !== f.priority) return false;
    if (f.project === 'none' && t.projectId) return false;
    if (f.project !== 'all' && f.project !== 'none' && t.projectId !== f.project) return false;
    if (f.date === 'overdue' && !(t.dueDate && t.dueDate < today && !isDone(t))) return false;
    if (f.date === 'today' && t.dueDate !== today) return false;
    if (f.date === 'week' && !(t.dueDate && t.dueDate >= today && t.dueDate <= week)) return false;
    if (f.date === 'none' && t.dueDate) return false;
    return true;
  });
}

export function sortTasks(tasks: Task[], key: SortKey): Task[] {
  const list = tasks.slice();
  const due = (t: Task) => t.dueDate ?? '9999-99-99';
  switch (key) {
    case 'due':
      return list.sort((a, b) => due(a).localeCompare(due(b)) || PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority]);
    case 'priority':
      return list.sort((a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority] || due(a).localeCompare(due(b)));
    case 'created':
      return list.sort((a, b) => b.createdAt - a.createdAt);
    case 'title':
      return list.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    default:
      // Smart: in-progress first, then priority, then due date.
      return list.sort((a, b) => Number(b.status === 'in_progress') - Number(a.status === 'in_progress') || sortByPriorityThenDue(a, b));
  }
}

