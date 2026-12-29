/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { GoalEditor, ProjectEditor, RecurringTaskEditor, TaskEditor } from './forms';
import type { TaskInput } from '../data/store';
import type { Goal, Project, RecurringTask, Task } from '../data/types';
import { navigate } from '../lib/router';

type Editor =
  | { kind: 'task'; task?: Task; defaults?: Partial<TaskInput> }
  | { kind: 'project'; project?: Project; openAfterCreate?: boolean }
  | { kind: 'goal'; goal?: Goal }
  | { kind: 'recurring'; task?: RecurringTask }
  | null;

interface UIValue {
  openTask: (task?: Task, defaults?: Partial<TaskInput>) => void;
  openProject: (project?: Project, openAfterCreate?: boolean) => void;
  openGoal: (goal?: Goal) => void;
  openRecurring: (task?: RecurringTask) => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean | ((p: boolean) => boolean)) => void;
  /** Registers the project-detail 3D viewer's suspend/resume API so the
   * project editor can coordinate and avoid two WebGL renderers at once.
   * Deliberately a stable callback: the current API lives in a ref, so
   * registration never changes the context value or triggers re-registration
   * cycles. */
  registerDetailViewer: (api: { suspend: () => void; resume: () => void } | null) => void;
}

const Ctx = createContext<UIValue | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const [editor, setEditor] = useState<Editor>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Current detail viewer API, kept in a ref so callers (editor preview) can
   * suspend/resume it without the context value changing on every registration. */
  const detailViewerApiRef = useRef<{ suspend: () => void; resume: () => void } | null>(null);

  // Stable registration callback: only updates the ref, never the context value.
  const registerDetailViewer = useCallback(
    (api: { suspend: () => void; resume: () => void } | null) => {
      detailViewerApiRef.current = api;
    },
    [],
  );

  const close = useCallback(() => {
    setEditor(null);
    // Resume the detail renderer when the editor closes, if it still exists.
    detailViewerApiRef.current?.resume();
  }, []);

  const openProject = useCallback(
    (project?: Project, openAfterCreate?: boolean) => {
      // Suspend the detail viewer while the project editor is open so only one
      // WebGL renderer runs at a time.
      detailViewerApiRef.current?.suspend();
      setEditor({ kind: 'project', project, openAfterCreate });
    },
    [],
  );

  const value = useMemo<UIValue>(
    () => ({
      openTask: (task, defaults) => setEditor({ kind: 'task', task, defaults }),
      openProject,
      openGoal: (goal) => setEditor({ kind: 'goal', goal }),
      openRecurring: (task) => setEditor({ kind: 'recurring', task }),
      paletteOpen,
      setPaletteOpen,
      registerDetailViewer,
    }),
    [paletteOpen, openProject, registerDetailViewer],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {editor?.kind === 'task' && <TaskEditor key={editor.task?.id ?? 'new'} task={editor.task} defaults={editor.defaults} onClose={close} />}
      {editor?.kind === 'project' && (
        <ProjectEditor
          project={editor.project}
          onClose={close}
          onCreated={editor.openAfterCreate ? (p: Project) => navigate('projects', p.id) : undefined}
        />
      )}
      {editor?.kind === 'goal' && <GoalEditor goal={editor.goal} onClose={close} />}
      {editor?.kind === 'recurring' && <RecurringTaskEditor task={editor.task} onClose={close} />}
    </Ctx.Provider>
  );
}

export function useUI() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useUI must be used inside <UIProvider>');
  return ctx;
}
