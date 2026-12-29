import { useState, useMemo, memo, type FormEvent, useEffect, useRef } from 'react';
import { Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import { Segmented } from './ui';
import { Project3DViewer } from './Project3DViewer';
import { useStore, type GoalInput, type ProjectInput, type TaskInput, type RecurringTaskInput } from '../data/store';
import { importAsset, getMetadata, deleteAsset } from '../graphics3d/asset-storage';
import { validateGlb, validateEmbeddedTextures, type GlbMetadata } from '../graphics3d/glb-validator';
import { useToast } from './Toast';
import { useConfirm } from './Confirm';
import { PRIORITIES, PROJECT_STATUSES, RECURRENCE_FREQS, TASK_STATUSES, type Goal, type Priority, type Project, type RecurrenceFreq, type RecurringTask, type Task, type TaskStatus } from '../data/types';
import { todayKey } from '../lib/date';
import { useLang } from '../lib/i18n';
import { cx } from '../lib/id';

function FieldError({ id, msg }: { id: string; msg?: string }) {
  if (!msg) return null;
  return (
    <span id={id} className="field__error" role="alert">
      {msg}
    </span>
  );
}

// ───────────────────────── Task ─────────────────────────

function TaskEditorInner({ task, defaults, onClose }: { task?: Task; defaults?: Partial<TaskInput>; onClose: () => void }) {
  const { data, actions } = useStore();
  const { t } = useLang();
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState<TaskInput & { status: TaskStatus }>(() => ({
    title: task?.title ?? defaults?.title ?? '',
    description: task?.description ?? defaults?.description ?? '',
    priority: task?.priority ?? defaults?.priority ?? 'medium',
    dueDate: task?.dueDate ?? defaults?.dueDate ?? null,
    projectId: task?.projectId ?? defaults?.projectId ?? null,
    status: task?.status ?? defaults?.status ?? 'todo',
  }));
  const [error, setError] = useState<string>();
  const projects = useMemo(() => data.projects.filter((p) => !p.archived || p.id === form.projectId), [data.projects, form.projectId]);
  const prioOptions = PRIORITIES.map((p) => ({ value: p, label: t(`forms.task.priority.${p}`) }));
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (!title) return setError(t('forms.task.error.titleRequired'));
    if (title.length > 300) return setError(t('forms.task.error.titleTooLong'));
    if (task) {
      actions.updateTask(task.id, form);
      toast.success(t('forms.task.button.save'));
    } else {
      actions.addTask(form);
      toast.success(t('forms.task.button.create'));
    }
    onClose();
  };

  const remove = async () => {
    if (!task) return;
    const r = await confirm({ title: t('forms.task.button.delete'), body: <>“{task.title}” {t('forms.task.button.delete').toLowerCase()}.</>, confirmLabel: t('forms.task.button.delete'), tone: 'danger' });
    if (!r.ok) return;
    actions.deleteTask(task.id);
    toast.success(t('forms.task.button.delete'));
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={task ? t('forms.task.title.edit') : t('forms.task.title.create')}
      eyebrow={task ? t('forms.task.eyebrow.edit') : t('forms.task.eyebrow.create')}
      initialFocus="#task-title"
      footer={
        <>
          {task && (
            <button type="button" className="btn btn--ghost btn--danger-text mr-auto" onClick={remove}>
              <Trash2 size={15} /> {t('forms.task.button.delete')}
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {t('forms.common.cancel')}
          </button>
          <button type="submit" form="task-form" className="btn btn--primary">
            {task ? t('forms.task.button.save') : t('forms.task.button.create')}
          </button>
        </>
      }
    >
      <form id="task-form" className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">{t('forms.task.titleLabel')}</span>
          <input
            id="task-title"
            className="input input--lg"
            value={form.title}
            maxLength={300}
            onChange={(e) => {
              set('title', e.target.value);
              if (error) setError(undefined);
            }}
            placeholder={t('forms.task.titlePlaceholder')}
            aria-invalid={!!error}
            aria-describedby={error ? 'task-title-err' : undefined}
            autoComplete="off"
          />
          <FieldError id="task-title-err" msg={error} />
        </label>
        <label className="field">
          <span className="field__label">{t('forms.task.descriptionLabel')}</span>
          <textarea className="input textarea" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder={t('forms.task.descriptionPlaceholder')} />
        </label>
        <div className="field">
          <span className="field__label" id="prio-label">
            {t('forms.task.priorityLabel')}
          </span>
          <Segmented<Priority> label={t('forms.task.priorityLabel')} value={form.priority} options={prioOptions} onChange={(v) => set('priority', v)} />
        </div>
        <div className="form__grid">
          <label className="field">
            <span className="field__label">{t('forms.task.dueDateLabel')}</span>
            <div className="input-row">
              <input type="date" className="input" value={form.dueDate ?? ''} onChange={(e) => set('dueDate', e.target.value || null)} />
              {!form.dueDate && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('dueDate', todayKey())}>
                  {t('forms.common.today')}
                </button>
              )}
            </div>
          </label>
          <label className="field">
            <span className="field__label">{t('forms.task.statusLabel')}</span>
            <select className="input" value={form.status} onChange={(e) => set('status', e.target.value as TaskStatus)}>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`forms.task.status.${s}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span className="field__label">{t('forms.task.projectLabel')}</span>
          <select className="input" value={form.projectId ?? ''} onChange={(e) => set('projectId', e.target.value || null)}>
            <option value="">{t('forms.task.project.none')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.archived ? ' (archived)' : ''}
              </option>
            ))}
          </select>
        </label>
      </form>
    </Modal>
  );
}

export const TaskEditor = memo(TaskEditorInner);

// ───────────────────────── Project ─────────────────────────

function ProjectEditorInner({ project, onClose, onCreated }: { project?: Project; onClose: () => void; onCreated?: (p: Project) => void }) {
  const { data, actions } = useStore();
  const { t } = useLang();
  const graphicsEnabled = data.settings.graphics3dEnabled ?? true;
  const toast = useToast();
  const [form, setForm] = useState<ProjectInput>(() => ({
    name: project?.name ?? '',
    description: project?.description ?? '',
    status: project?.status ?? 'active',
    priority: project?.priority ?? 'medium',
    startDate: project?.startDate ?? todayKey(),
    deadline: project?.deadline ?? null,
    modelAssetId: project?.modelAssetId ?? null,
  }));
  const [errors, setErrors] = useState<{ name?: string; deadline?: string }>({});
  const prioOptions = PRIORITIES.map((p) => ({ value: p, label: t(`forms.project.priority.${p}`) }));
  const set = <K extends keyof ProjectInput>(k: K, v: ProjectInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  // ───── 3D miniature state ─────
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [importing, setImporting] = useState(false);
  const [modelError, setModelError] = useState<string>();
  const [glbMetadata, setGlbMetadata] = useState<GlbMetadata | null>(null);
  const [currentModelName, setCurrentModelName] = useState<string>();
  const [currentModelSize, setCurrentModelSize] = useState<number>();
  const importRef = useRef<{ id: string; isDuplicate: boolean } | null>(null);
  /** Ref to the uncontrolled GLB file input. Allows re-selecting the same file. */
  const inputRef = useRef<HTMLInputElement>(null);

  // Show the currently attached model (edit mode).
  useEffect(() => {
    const id = project?.modelAssetId ?? null;
    if (!id) {
      setCurrentModelName(undefined);
      setCurrentModelSize(undefined);
      return;
    }
    (async () => {
      const meta = await getMetadata(id);
      if (meta) {
        setCurrentModelName(meta.originalFilename);
        setCurrentModelSize(meta.fileSize);
      }
    })();
  }, [project?.modelAssetId]);

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const clearSelection = () => {
    setSelectedFile(null);
    setBuffer(null);
    setFileName('');
    setFileSize(0);
    setPreviewStatus('idle');
    setModelError(undefined);
    importRef.current = null;
  };

  const handleFile = async (file: File | null) => {
    setModelError(undefined);
    if (!file) {
      clearSelection();
      return;
    }
    if (!file.name.toLowerCase().endsWith('.glb')) {
      setModelError(t('forms.project.model.error.invalid'));
      clearSelection();
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setModelError(t('forms.project.model.error.invalid'));
      clearSelection();
      return;
    }

    setSelectedFile(file);
    setFileName(file.name);
    setFileSize(file.size);
    setPreviewStatus('loading');

    const buffer = await file.arrayBuffer();
    setBuffer(buffer);

    const validation = validateGlb(buffer);
    if (!validation.valid || !validation.binBytes) {
      setModelError(t('forms.project.model.error.invalid'));
      setPreviewStatus('error');
      setBuffer(null);
      return;
    }

    try {
      const gltfJson: { images?: Array<{ uri?: string; bufferView?: number; mimeType?: string }> } = {};
      // Reconstruct a minimal gltf JSON for texture validation from the GLB.
      const bytes = new Uint8Array(buffer);
      const header = new DataView(buffer);
      let offset = 12;
      while (offset + 8 <= bytes.length) {
        const chunkLength = header.getUint32(offset, true);
        const chunkType = header.getUint32(offset + 4, true);
        if (chunkType === 0x4e4f534a) {
          const parsed = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset + 8, chunkLength)));
          gltfJson.images = (parsed && typeof parsed === 'object' && Array.isArray(parsed.images)) ? parsed.images : [];
          break;
        }
        offset += 8 + Math.ceil(chunkLength / 4) * 4;
      }
      const textureCheck = await validateEmbeddedTextures(gltfJson, validation.binBytes);
      if (!textureCheck.valid) {
        setModelError(t('forms.project.model.error.texture'));
        setPreviewStatus('error');
        setBuffer(null);
        return;
      }

      setGlbMetadata(validation.metadata ?? null);
      setPreviewStatus('ready');
    } catch {
      setModelError(t('forms.project.model.error.invalid'));
      setPreviewStatus('error');
      setBuffer(null);
    }
  };

  const removeModel = () => {
    // Mark for removal; persisted only on explicit submit.
    setForm((f) => ({ ...f, modelAssetId: null }));
    clearSelection();
    setModelError(undefined);
  };

  /** Open the file picker so the user can choose a replacement GLB. */
  const replaceModel = () => {
    inputRef.current?.click();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: typeof errors = {};
    if (!form.name.trim()) errs.name = t('forms.project.error.nameRequired');
    if (form.startDate && form.deadline && form.deadline < form.startDate) errs.deadline = t('forms.project.error.deadlineBeforeStart');
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setImporting(true);
    try {
      // Start from the existing project reference. A normal edit keeps the
      // attached model; only a newly selected file (or an explicit removal
      // already applied to form.modelAssetId) can change it.
      let modelAssetId: string | null = form.modelAssetId ?? null;

      // Persist a newly selected candidate model before creating/updating the project.
      if (buffer && selectedFile) {
        const result = await importAsset(selectedFile.name, buffer, glbMetadata!);
        importRef.current = { id: result.id, isDuplicate: !!result.duplicate };
        modelAssetId = result.id;
        if (!result.imported && !result.duplicate) {
          throw new Error(result.error || 'Failed to import model asset.');
        }
      }

      const input: ProjectInput = { ...form, modelAssetId };

      if (project) {
        actions.updateProject(project.id, input);
        toast.success(t('forms.project.button.save'));
      } else {
        const p = actions.addProject(input);
        toast.success(t('forms.project.button.create'));
        onCreated?.(p);
      }
      onClose();
    } catch (err) {
      // Clean up a newly imported orphan asset if the project operation failed.
      if (importRef.current && !importRef.current.isDuplicate) {
        void deleteAsset(importRef.current.id).catch(() => {
          /* preserve stability; orphan is left for later reference audit */
        });
      }
      setImporting(false);
      throw err;
    } finally {
      if (!project && importRef.current) {
        importRef.current = null;
      }
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={project ? t('forms.project.title.edit') : t('forms.project.title.create')}
      eyebrow={project ? t('forms.project.eyebrow.edit') : t('forms.project.eyebrow.create')}
      initialFocus="#project-name"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {t('forms.common.cancel')}
          </button>
          <button type="submit" form="project-form" className="btn btn--primary" disabled={importing}>
            {importing ? t('forms.project.model.saving') : project ? t('forms.project.button.save') : t('forms.project.button.create')}
          </button>
        </>
      }
    >
      <form id="project-form" className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">{t('forms.project.nameLabel')}</span>
          <input
            id="project-name"
            className="input input--lg"
            value={form.name}
            maxLength={200}
            onChange={(e) => set('name', e.target.value)}
            placeholder={t('forms.project.namePlaceholder')}
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? 'pn-err' : undefined}
            autoComplete="off"
          />
          <FieldError id="pn-err" msg={errors.name} />
        </label>
        <label className="field">
          <span className="field__label">{t('forms.project.descriptionLabel')}</span>
          <textarea className="input textarea" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder={t('forms.project.descriptionPlaceholder')} />
        </label>
        <div className="form__grid">
          <label className="field">
            <span className="field__label">{t('forms.project.statusLabel')}</span>
            <select className="input" value={form.status} onChange={(e) => set('status', e.target.value as ProjectInput['status'])}>
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`forms.project.status.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span className="field__label">{t('forms.project.priorityLabel')}</span>
            <Segmented<Priority> label={t('forms.project.priorityLabel')} value={form.priority} options={prioOptions} onChange={(v) => set('priority', v)} />
          </div>
          <label className="field">
            <span className="field__label">{t('forms.project.startDateLabel')}</span>
            <input type="date" className="input" value={form.startDate ?? ''} onChange={(e) => set('startDate', e.target.value || null)} />
          </label>
          <label className="field">
            <span className="field__label">{t('forms.project.deadlineLabel')}</span>
            <input
              type="date"
              className="input"
              value={form.deadline ?? ''}
              min={form.startDate ?? undefined}
              onChange={(e) => set('deadline', e.target.value || null)}
              aria-invalid={!!errors.deadline}
              aria-describedby={errors.deadline ? 'pd-err' : undefined}
            />
            <FieldError id="pd-err" msg={errors.deadline} />
          </label>
        </div>

        {/* ───── Add 3D miniature ───── */}
        <section className="field model-section" aria-labelledby="model-section-label">
          <span id="model-section-label" className="field__label">{t('forms.project.model.section')}</span>
          <span className="muted" style={{ fontSize: '12px', marginLeft: '8px' }}>{t('forms.project.model.optional')}</span>

          <label className="field">
            <span className="field__label">{t('forms.project.model.select')}</span>
            <input
              ref={inputRef}
              type="file"
              accept=".glb"
              onChange={(e) => handleFile((e.target as HTMLInputElement).files?.[0] ?? null)}
              // Keep the input uncontrolled: clearing via ref lets the user pick
              // the same file again after a previous selection.
              onClick={() => {
                if (inputRef.current) inputRef.current.value = '';
              }}
              disabled={importing || !graphicsEnabled}
              className="input"
            />
            {!graphicsEnabled && (
              <span className="muted text-danger" style={{ fontSize: '12px', display: 'block', marginTop: '6px' }}>
                {t('forms.project.model.previewDisabled')}
              </span>
            )}
            {modelError && <FieldError id="model-err" msg={modelError} />}
          </label>

          {!graphicsEnabled && (
            <div className="model-selection">
              <span className="muted text-danger">{t('forms.project.model.previewDisabled')}</span>
            </div>
          )}
          {graphicsEnabled && selectedFile && (
            <div className="model-selection">
              <span className="mono">{fileName}</span>
              <span className="muted">· {formatFileSize(fileSize)}</span>
            </div>
          )}

          {graphicsEnabled && previewStatus === 'loading' && <span className="muted">{t('forms.project.model.validating')}</span>}
          {graphicsEnabled && previewStatus === 'ready' && (
            <div className="model-preview">
              <Project3DViewer modelAssetId={null} buffer={buffer} />
            </div>
          )}
          {graphicsEnabled && previewStatus === 'error' && !modelError && <span className="muted text-danger">{t('forms.project.model.error.invalid')}</span>}

          {form.modelAssetId && currentModelName && (
            <div className="model-current">
              <strong>{t('forms.project.model.current')}: </strong>
              <span className="mono">{currentModelName}</span>{currentModelSize != null && ` · ${formatFileSize(currentModelSize)}`}
              <button type="button" className="btn btn--ghost btn--sm" onClick={removeModel} disabled={importing}>
                {t('forms.project.model.remove')}
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={replaceModel} disabled={importing}>
                {t('forms.project.model.replace')}
              </button>
            </div>
          )}
          {!form.modelAssetId && selectedFile && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={clearSelection} disabled={importing}>
              {t('forms.project.model.remove')}
            </button>
          )}
        </section>

        <p className="form__note">{t('forms.project.progressNote')}</p>
      </form>
    </Modal>
  );
}

export const ProjectEditor = memo(ProjectEditorInner);

// ───────────────────────── Goal ─────────────────────────

function GoalEditorInner({ goal, onClose }: { goal?: Goal; onClose: () => void }) {
  const { actions } = useStore();
  const { t } = useLang();
  const toast = useToast();
  const [form, setForm] = useState({
    title: goal?.title ?? '',
    description: goal?.description ?? '',
    target: goal ? String(goal.target) : '10',
    current: goal ? String(goal.current) : '0',
    unit: goal?.unit ?? '',
    targetDate: goal?.targetDate ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const target = Number(form.target);
    const current = Number(form.current);
    if (!form.title.trim()) errs.title = t('forms.goal.error.titleRequired');
    if (!form.target.trim() || !Number.isFinite(target) || target <= 0) errs.target = t('forms.goal.error.targetRequired');
    if (!form.current.trim() || !Number.isFinite(current) || current < 0) errs.current = t('forms.goal.error.currentRequired');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const input: GoalInput = {
      title: form.title,
      description: form.description.trim(),
      target,
      current,
      unit: form.unit.trim(),
      targetDate: form.targetDate || null,
    };
    if (goal) {
      actions.updateGoal(goal.id, input);
      toast.success(t('forms.goal.button.save'));
    } else {
      actions.addGoal(input);
      toast.success(t('forms.goal.button.create'));
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={goal ? t('forms.goal.title.edit') : t('forms.goal.title.create')}
      eyebrow={goal ? t('forms.goal.eyebrow.edit') : t('forms.goal.eyebrow.create')}
      initialFocus="#goal-title"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {t('forms.common.cancel')}
          </button>
          <button type="submit" form="goal-form" className="btn btn--primary">
            {goal ? t('forms.goal.button.save') : t('forms.goal.button.create')}
          </button>
        </>
      }
    >
      <form id="goal-form" className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">{t('forms.goal.titleLabel')}</span>
          <input id="goal-title" className="input input--lg" value={form.title} maxLength={200} onChange={(e) => set('title', e.target.value)} placeholder={t('forms.goal.titlePlaceholder')} aria-invalid={!!errors.title} autoComplete="off" />
          <FieldError id="gt-err" msg={errors.title} />
        </label>
        <label className="field">
          <span className="field__label">{t('forms.goal.descriptionLabel')}</span>
          <textarea className="input textarea" rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder={t('forms.goal.descriptionPlaceholder')} />
        </label>
        <div className="form__grid form__grid--3">
          <label className="field">
            <span className="field__label">{t('forms.goal.currentLabel')}</span>
            <input type="number" min={0} step="any" inputMode="decimal" className="input" value={form.current} onChange={(e) => set('current', e.target.value)} aria-invalid={!!errors.current} />
            <FieldError id="gc-err" msg={errors.current} />
          </label>
          <label className="field">
            <span className="field__label">{t('forms.goal.targetLabel')}</span>
            <input type="number" min={0} step="any" inputMode="decimal" className="input" value={form.target} onChange={(e) => set('target', e.target.value)} aria-invalid={!!errors.target} />
            <FieldError id="gtg-err" msg={errors.target} />
          </label>
          <label className="field">
            <span className="field__label">{t('forms.goal.unitLabel')}</span>
            <input className="input" value={form.unit} maxLength={40} onChange={(e) => set('unit', e.target.value)} placeholder={t('forms.goal.unitPlaceholder')} />
          </label>
        </div>
        <label className="field">
          <span className="field__label">{t('forms.goal.targetDateLabel')}</span>
          <input type="date" className="input" value={form.targetDate} onChange={(e) => set('targetDate', e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}

export const GoalEditor = memo(GoalEditorInner);

// ───────────────────────── Recurring Task ─────────────────────────

const WEEK_DAYS: { value: 0 | 1 | 2 | 3 | 4 | 5 | 6; label: string; short: string }[] = [
  { value: 1, label: 'recurring.day.monday', short: 'recurring.day.mon' },
  { value: 2, label: 'recurring.day.tuesday', short: 'recurring.day.tue' },
  { value: 3, label: 'recurring.day.wednesday', short: 'recurring.day.wed' },
  { value: 4, label: 'recurring.day.thursday', short: 'recurring.day.thu' },
  { value: 5, label: 'recurring.day.friday', short: 'recurring.day.fri' },
  { value: 6, label: 'recurring.day.saturday', short: 'recurring.day.sat' },
  { value: 0, label: 'recurring.day.sunday', short: 'recurring.day.sun' },
];

function RecurringTaskEditorInner({ task, onClose }: { task?: RecurringTask; onClose: () => void }) {
  const { data, actions } = useStore();
  const { t } = useLang();
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState<RecurringTaskInput>(() => ({
    title: task?.title ?? '',
    description: task?.description ?? '',
    priority: task?.priority ?? 'medium',
    projectId: task?.projectId ?? null,
    freq: task?.freq ?? 'daily',
    weekDays: task?.weekDays ?? [],
    monthDay: task?.monthDay ?? null,
    startDate: task?.startDate ?? todayKey(),
    endDate: task?.endDate ?? null,
    status: task?.status ?? 'active',
  }));
  const [error, setError] = useState<string>();
  const projects = useMemo(() => data.projects.filter((p) => !p.archived || p.id === form.projectId), [data.projects, form.projectId]);
  const freqOptions = RECURRENCE_FREQS.map((f) => ({ value: f, label: t(`forms.recurring.freq.${f}`) }));
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (!title) return setError(t('forms.recurring.error.titleRequired'));
    if (form.freq === 'custom' && form.weekDays.length === 0) return setError(t('forms.recurring.error.customDaysRequired'));
    if (form.freq === 'monthly' && (form.monthDay === null || form.monthDay < 1 || form.monthDay > 31)) return setError(t('forms.recurring.error.monthDayRequired'));
    if (task) {
      actions.updateRecurringTask(task.id, form);
      toast.success(t('forms.recurring.button.save'));
    } else {
      actions.addRecurringTask(form);
      toast.success(t('forms.recurring.button.create'));
    }
    onClose();
  };

  const remove = async () => {
    if (!task) return;
    const r = await confirm({ title: t('forms.recurring.button.delete'), body: <>“{task.title}” {t('forms.recurring.button.delete').toLowerCase()}.</>, confirmLabel: t('forms.recurring.button.delete'), tone: 'danger' });
    if (!r.ok) return;
    actions.deleteRecurringTask(task.id);
    toast.success(t('forms.recurring.button.delete'));
    onClose();
  };

  const showCustomDays = form.freq === 'weekly' || form.freq === 'custom';
  const showMonthDay = form.freq === 'monthly';

  return (
    <Modal
      open
      onClose={onClose}
      title={task ? t('forms.recurring.title.edit') : t('forms.recurring.title.create')}
      eyebrow={task ? t('forms.recurring.eyebrow.edit') : t('forms.recurring.eyebrow.create')}
      initialFocus="#recurring-title"
      footer={
        <>
          {task && (
            <button type="button" className="btn btn--ghost btn--danger-text mr-auto" onClick={remove}>
              <Trash2 size={15} /> {t('forms.recurring.button.delete')}
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {t('forms.common.cancel')}
          </button>
          <button type="submit" form="recurring-form" className="btn btn--primary">
            {task ? t('forms.recurring.button.save') : t('forms.recurring.button.create')}
          </button>
        </>
      }
    >
      <form id="recurring-form" className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">{t('forms.task.titleLabel')}</span>
          <input
            id="recurring-title"
            className="input input--lg"
            value={form.title}
            maxLength={300}
            onChange={(e) => {
              set('title', e.target.value);
              if (error) setError(undefined);
            }}
            placeholder={t('forms.task.titlePlaceholder')}
            aria-invalid={!!error}
            aria-describedby={error ? 'recurring-title-err' : undefined}
            autoComplete="off"
          />
          <FieldError id="recurring-title-err" msg={error} />
        </label>
        <label className="field">
          <span className="field__label">{t('forms.task.descriptionLabel')}</span>
          <textarea className="input textarea" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder={t('forms.task.descriptionPlaceholder')} />
        </label>
        <div className="field">
          <span className="field__label" id="prio-label">
            {t('forms.task.priorityLabel')}
          </span>
          <Segmented<Priority> label={t('forms.task.priorityLabel')} value={form.priority} options={PRIORITIES.map((p) => ({ value: p, label: t(`forms.task.priority.${p}`) }))} onChange={(v) => set('priority', v)} />
        </div>
        <div className="form__grid">
          <label className="field">
            <span className="field__label">{t('forms.recurring.freqLabel')}</span>
            <Segmented<RecurrenceFreq> label={t('forms.recurring.freqLabel')} value={form.freq} options={freqOptions} onChange={(v) => set('freq', v)} />
          </label>
          <label className="field">
            <span className="field__label">{t('forms.recurring.startDateLabel')}</span>
            <input type="date" className="input" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
          </label>
        </div>
        {showCustomDays && (
          <div className="field">
            <span className="field__label">{t('forms.recurring.customDaysLabel')}</span>
            <div className="weekday-picker" role="group" aria-label={t('forms.recurring.customDaysLabel')}>
              {WEEK_DAYS.map((day) => (
                <label key={day.value} className={cx('weekday-btn', form.weekDays.includes(day.value) && 'is-selected')}>
                  <input
                    type="checkbox"
                    checked={form.weekDays.includes(day.value)}
                    onChange={(e) => set('weekDays', e.target.checked ? [...form.weekDays, day.value] : form.weekDays.filter((d) => d !== day.value))}
                    aria-label={t(day.label)}
                  />
                  <span>{t(day.short)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {showMonthDay && (
          <label className="field">
            <span className="field__label">{t('forms.recurring.monthDayLabel')}</span>
            <input type="number" min={1} max={31} className="input input--sm" value={form.monthDay ?? ''} onChange={(e) => set('monthDay', e.target.value ? Number(e.target.value) : null)} />
          </label>
        )}
        <label className="field">
          <span className="field__label">{t('forms.recurring.endDateLabel')}</span>
          <input type="date" className="input" value={form.endDate ?? ''} onChange={(e) => set('endDate', e.target.value || null)} />
        </label>
        <label className="field">
          <span className="field__label">{t('forms.recurring.statusLabel')}</span>
          <select className="input" value={form.status} onChange={(e) => set('status', e.target.value as RecurringTask['status'])}>
            <option value="active">{t('forms.recurring.status.active')}</option>
            <option value="paused">{t('forms.recurring.status.paused')}</option>
            <option value="archived">{t('forms.recurring.status.archived')}</option>
          </select>
        </label>
        <label className="field">
          <span className="field__label">{t('forms.task.projectLabel')}</span>
          <select className="input" value={form.projectId ?? ''} onChange={(e) => set('projectId', e.target.value || null)}>
            <option value="">{t('forms.task.project.none')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.archived ? ` (${t('projects.archived')})` : ''}
              </option>
            ))}
          </select>
        </label>
      </form>
    </Modal>
  );
}

export const RecurringTaskEditor = memo(RecurringTaskEditorInner);
