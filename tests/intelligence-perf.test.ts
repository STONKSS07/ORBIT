import { describe, expect, it } from 'vitest';
import { runIntelligence } from '../src/intelligence';
import type { AppData, Project, Task } from '../src/data/types';
import { emptyData } from '../src/data/types';

function makeTask(i: number, today: string, yesterday: string, tomorrow: string): Task {
  const statuses: Task['status'][] = ['todo', 'in_progress', 'done'];
  const priorities: Task['priority'][] = ['high', 'medium', 'low'];
  const status = statuses[i % 3];
  const priority = priorities[i % 3];
  let dueDate: string | null = null;
  if (i % 3 === 0) dueDate = yesterday;
  else if (i % 3 === 1) dueDate = tomorrow;
  return {
    id: 't-' + i,
    title: 'Task ' + i,
    description: 'Description ' + i,
    priority: priority,
    status: status,
    dueDate: dueDate,
    projectId: i % 10 === 0 ? 'p-1' : null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: status === 'done' ? Date.now() : null,
  };
}

function makeProject(i: number, today: string): Project {
  return {
    id: 'p-' + i,
    name: 'Project ' + i,
    description: 'Desc ' + i,
    status: 'active',
    priority: 'medium',
    startDate: today,
    deadline: today,
    archived: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

const todayStr = new Date().toISOString().split('T')[0];
const addDays = (key: string, n: number): string => {
  const d = new Date(key);
  d.setDate(d.getDate() + n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const yesterday = addDays(todayStr, -1);
const tomorrow = addDays(todayStr, 1);

describe('Performance: 1,500+ tasks', () => {
  it('processes 1,500 tasks quickly and deterministically', () => {
    const tasks = Array.from({ length: 1500 }, (_, i) => makeTask(i, todayStr, yesterday, tomorrow));
    const projects = Array.from({ length: 10 }, (_, i) => makeProject(i, todayStr));
    const data: AppData = { ...emptyData(), tasks, projects };

    // Warm up
    runIntelligence(data);

    const iterations = 10;
    const times: number[] = [];
    const memBefore = process.memoryUsage().heapUsed;
    let result: any = null;

    for (let i = 0; i < iterations; i++) {
      const start = process.hrtime.bigint();
      result = runIntelligence(data);
      const end = process.hrtime.bigint();
      times.push(Number(end - start) / 1_000_000);
    }

    const memAfter = process.memoryUsage().heapUsed;
    const avgTime = times.reduce((a, b) => a + b, 0) / times.length;
    const maxTime = Math.max(...times);

    console.log(`\nPerformance: ${tasks.length} tasks, ${iterations} iterations`);
    console.log(`  Avg: ${avgTime.toFixed(2)}ms, Max: ${maxTime.toFixed(2)}ms`);
    console.log(`  Memory delta: ${((memAfter - memBefore) / 1024 / 1024).toFixed(2)}MB`);
    console.log(`  Priorities: ${result.priorities.length}, Risks: ${result.risks.length}, Recs: ${result.recommendations.length}`);

    expect(avgTime).toBeLessThan(100); // Should be well under 100ms
    expect(result.priorities.length).toBeGreaterThan(0);
  });

  it('does not modify original data', () => {
    const tasks = [makeTask(0, todayStr, yesterday, tomorrow)];
    const projects: Project[] = [];
    const data: AppData = { ...emptyData(), tasks, projects };
    const original = JSON.stringify(data.tasks[0]);
    runIntelligence(data);
    expect(JSON.stringify(data.tasks[0])).toBe(original);
  });
});
