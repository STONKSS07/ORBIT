/* eslint-disable react-refresh/only-export-components */
import { memo } from 'react';
import { Check, FolderKanban, Pencil, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { Project, RecurringTask, Task } from '../data/types';
import { DueChip, PriorityBadge } from './ui';
import { cx } from '../lib/id';
import { useActions } from '../data/store';
import { useUI } from './UIContext';
import { useConfirm } from './Confirm';
import { useToast } from './Toast';
import { useLang } from '../lib/i18n';

export function TaskCheck({ task, onToggle }: { task: Task; onToggle: () => void }) {
  const { t } = useLang();
  const done = task.status === 'done';
  return (
    <label className={cx('tcheck', done && 'is-done', task.status === 'in_progress' && 'is-progress')}>
      <input type="checkbox" checked={done} onChange={onToggle} aria-label={done ? t('taskRow.markAsNotDone', { title: task.title }) : t('taskRow.markAsDone', { title: task.title })} />
      <span className="tcheck__box" aria-hidden>
        <Check size={12} strokeWidth={3} />
      </span>
    </label>
  );
}

export function useDeleteTask() {
  const actions = useActions();
  const confirm = useConfirm();
  const toast = useToast();
  const { t } = useLang();
  return async (task: Task) => {
    const r = await confirm({ title: t('taskRow.deleteTitle'), body: t('taskRow.deleteConfirm', { title: task.title }), confirmLabel: t('taskRow.deleteConfirmLabel'), tone: 'danger' });
    if (!r.ok) return;
    actions.deleteTask(task.id);
    toast.success(t('taskRow.taskDeleted'));
  };
}

export function useDeleteRecurringTask() {
  const actions = useActions();
  const confirm = useConfirm();
  const toast = useToast();
  const { t } = useLang();
  return async (task: RecurringTask) => {
    const r = await confirm({ title: t('recurring.delete.title'), body: t('recurring.delete.body'), confirmLabel: t('recurring.delete.confirm'), cancelLabel: t('common.cancel'), tone: 'danger' });
    if (!r.ok) return;
    actions.deleteRecurringTask(task.id);
    toast.success(t('recurring.deleted'));
  };
}

/** Quick status toggle: todo <-> in_progress. Never rendered for done or recurring tasks. */
function TaskStatusToggle({ task }: { task: Task }) {
  const actions = useActions();
  const { t } = useLang();
  if (task.recurrenceId || task.status === 'done') return null;
  const target: 'todo' | 'in_progress' = task.status === 'todo' ? 'in_progress' : 'todo';
  const label = t(`labels.taskStatus.${target}`);
  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    actions.setTaskStatus(task.id, target);
  };
  const icon = task.status === 'todo' ? <Play size={14} aria-hidden /> : <RotateCcw size={14} aria-hidden />;
  return (
    <button type="button" className="icon-btn icon-btn--sm" onClick={onClick} aria-label={label} title={label}>
      {icon}
    </button>
  );
}

function TaskRowInner({ task, project, showProject = true, compact }: { task: Task; project?: Project; showProject?: boolean; compact?: boolean }) {
  const actions = useActions();
  const ui = useUI();
  const { t } = useLang();
  const del = useDeleteTask();
  const done = task.status === 'done';
  // Normal, non-done tasks get the quick todo <-> in_progress toggle.
  const showToggle = !task.recurrenceId && task.status !== 'done';
  return (
    <li className={cx('trow', done && 'is-done', compact && 'trow--compact')} data-task-id={task.id}>
      <TaskCheck task={task} onToggle={() => actions.toggleTask(task.id)} />
      <button className="trow__main" onClick={() => ui.openTask(task)} aria-label={t('row.editTask', { title: task.title })}>
        <span className="trow__title">{task.title}</span>
        {!compact && task.description && <span className="trow__desc">{task.description}</span>}
      </button>
      <div className="trow__meta">
        {task.status === 'in_progress' && <span className="pill pill--in_progress pill--xs">{t('taskRow.inProgress')}</span>}
        {showProject && project && (
          <a className="trow__project" href={`#/projects/${project.id}`} title={project.name}>
            <FolderKanban size={12} aria-hidden />
            <span>{project.name}</span>
          </a>
        )}
        <DueChip date={task.dueDate} done={done} />
        <PriorityBadge priority={task.priority} compact />
      </div>
      {(!compact || showToggle) && (
        <div className={cx('trow__actions', compact && 'trow__actions--compact')}>
          {!compact && (
            <>
              <button className="icon-btn icon-btn--sm" onClick={() => ui.openTask(task)} aria-label={t('row.edit', { title: task.title })}>
                <Pencil size={14} />
              </button>
              <button className="icon-btn icon-btn--sm icon-btn--danger" onClick={() => del(task)} aria-label={t('row.delete', { title: task.title })}>
                <Trash2 size={14} />
              </button>
            </>
          )}
          {showToggle && <TaskStatusToggle task={task} />}
        </div>
      )}
    </li>
  );
}

export const TaskRow = memo(TaskRowInner);
