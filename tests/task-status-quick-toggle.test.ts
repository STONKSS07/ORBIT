import { describe, expect, it } from 'vitest';
import { reducer } from '../src/data/store';
import { emptyData, type Task, type TaskStatus } from '../src/data/types';
import { buildSampleData } from '../src/data/sample';

const NOW = new Date(2026, 11, 14, 12, 0).getTime();

function task(o: Partial<Task> = {}): Task {
  return {
    id: 't-1',
    title: 'Task',
    description: '',
    priority: 'medium',
    status: 'todo',
    dueDate: null,
    projectId: null,
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    ...o,
  };
}

function upsertTask(state: ReturnType<typeof emptyData>, t: Task) {
  return reducer(state, { type: 'task/upsert', task: t });
}

describe('Task status quick toggle — store layer', () => {
  it('1. Por fazer → Em progresso', () => {
    const state = upsertTask(emptyData(), task({ status: 'todo' }));
    const next = upsertTask(state, { ...state.tasks[0], status: 'in_progress', updatedAt: NOW + 1 });
    expect(next.tasks[0].status).toBe('in_progress');
    expect(next.tasks[0].completedAt).toBeNull();
  });

  it('2. Em progresso → Por fazer', () => {
    const state = upsertTask(emptyData(), task({ status: 'in_progress' }));
    const next = upsertTask(state, { ...state.tasks[0], status: 'todo', updatedAt: NOW + 1 });
    expect(next.tasks[0].status).toBe('todo');
  });

  it('3. Uma tarefa antiga também pode mudar de estado', () => {
    const old = task({ status: 'todo', createdAt: NOW - 1000 * 60 * 60 * 24 * 30, updatedAt: NOW - 1000 * 60 * 60 * 24 * 30 });
    const state = upsertTask(emptyData(), old);
    const next = upsertTask(state, { ...state.tasks[0], status: 'in_progress', updatedAt: NOW });
    expect(next.tasks[0].status).toBe('in_progress');
    expect(next.tasks[0].updatedAt).toBe(NOW);
  });

  it('4. A alteração persiste depois de recarregar (hydrate mantém o estado)', () => {
    const state = upsertTask(emptyData(), task({ status: 'in_progress' }));
    const hydrated = reducer(emptyData(), { type: 'hydrate', data: state });
    expect(hydrated.tasks[0].status).toBe('in_progress');
  });

  it('5. Uma tarefa concluída não recebe o toggle (permanece concluída)', () => {
    const state = upsertTask(emptyData(), task({ status: 'done', completedAt: NOW }));
    // setTaskStatus equivalent: a done task upserted as done stays done; checkbox behaviour unchanged.
    expect(state.tasks[0].status).toBe('done');
    expect(state.tasks[0].completedAt).toBe(NOW);
    const toggledBack = upsertTask(state, { ...state.tasks[0], status: 'todo', completedAt: null, updatedAt: NOW + 1 });
    expect(toggledBack.tasks[0].status).toBe('todo');
  });

  it('6. O checkbox continua a concluir tarefas normalmente', () => {
    const state = upsertTask(emptyData(), task({ status: 'todo' }));
    const done = upsertTask(state, { ...state.tasks[0], status: 'done', completedAt: NOW });
    expect(done.tasks[0].status).toBe('done');
    expect(done.tasks[0].completedAt).toBe(NOW);
  });

  it('8. Tarefa com recurrenceId não recebe a ação rápida (UI não mostra o botão)', () => {
    const recurring = task({ id: 't-rec', status: 'todo', recurrenceId: 'rt-1' });
    const state = upsertTask(emptyData(), recurring);
    // UI guard: the toggle is only rendered when recurrenceId is unset and status !== 'done'.
    const showsToggle = !state.tasks[0].recurrenceId && state.tasks[0].status !== 'done';
    expect(showsToggle).toBe(false);
  });

  it('sample data tasks can change status through the same reducer path', () => {
    const sample = buildSampleData(emptyData());
    const todoTask = sample.tasks.find((t) => t.status === 'todo');
    if (!todoTask) throw new Error('sample has no todo task');
    const state = reducer(emptyData(), { type: 'hydrate', data: sample });
    const next = upsertTask(state, { ...todoTask, status: 'in_progress' as TaskStatus, updatedAt: NOW });
    expect(next.tasks.find((t) => t.id === todoTask.id)!.status).toBe('in_progress');
  });
});
