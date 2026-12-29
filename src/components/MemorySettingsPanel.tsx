import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Brain,
  Check,
  Edit3,
  HardDrive,
  Link2,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useStore, type Actions } from '../data/store';
import { useToast } from './Toast';
import { useConfirm, type ConfirmOptions } from './Confirm';
import { Modal } from './Modal';
import { Panel, Segmented } from './ui';
import { useLang } from '../lib/i18n';
import { formatDateTime } from '../lib/date';
import { cx } from '../lib/id';
import {
  BUILT_IN_MEMORY_CATEGORIES,
  type AppData,
  type BuiltInMemoryCategory,
  type Memory,
  type MemoryCategory,
  type MemoryEntityKind,
  type MemoryEntityRef,
  type MemoryStatus,
} from '../data/types';
import {
  MAX_MEMORY_CONTENT_LENGTH,
  MAX_MEMORY_TITLE_LENGTH,
  MemoryServiceError,
  getMemoryStats,
  searchMemories,
} from '../memory';

type StatusFilter = 'all' | MemoryStatus;

interface MemoryFormState {
  mode: 'create' | 'edit';
  editingId: string | null;
  title: string;
  category: MemoryCategory;
  content: string;
  tagsText: string;
  entityKind: '' | MemoryEntityKind;
  entityId: string;
}

const EMPTY_FORM: MemoryFormState = {
  mode: 'create',
  editingId: null,
  title: '',
  category: 'preferences',
  content: '',
  tagsText: '',
  entityKind: '',
  entityId: '',
};

const BUILT_IN_SET = new Set<string>(BUILT_IN_MEMORY_CATEGORIES);

function categoryLabel(category: MemoryCategory, t: (key: string) => string): string {
  if (BUILT_IN_SET.has(category)) {
    return t(`settings.memory.cat.${category as BuiltInMemoryCategory}`);
  }
  return category;
}

function resolveEntityLabel(
  ref: MemoryEntityRef,
  data: AppData,
  t: (key: string) => string,
): { kindLabel: string; name: string } {
  switch (ref.kind) {
    case 'task': {
      const item = data.tasks.find((x) => x.id === ref.id);
      return { kindLabel: t('settings.memory.modal.entityTask'), name: item?.title ?? ref.id };
    }
    case 'project': {
      const item = data.projects.find((x) => x.id === ref.id);
      return { kindLabel: t('settings.memory.modal.entityProject'), name: item?.name ?? ref.id };
    }
    case 'note': {
      const item = data.notes.find((x) => x.id === ref.id);
      return { kindLabel: t('settings.memory.modal.entityNote'), name: item?.title || ref.id };
    }
    case 'goal': {
      const item = data.goals.find((x) => x.id === ref.id);
      return { kindLabel: t('settings.memory.modal.entityGoal'), name: item?.title ?? ref.id };
    }
    case 'recurring_task': {
      const item = data.recurringTasks.find((x) => x.id === ref.id);
      return { kindLabel: t('settings.memory.modal.entityRecurring'), name: item?.title ?? ref.id };
    }
  }
}

function getEntityOptions(kind: MemoryEntityKind, data: AppData): Array<{ id: string; label: string }> {
  switch (kind) {
    case 'task':
      return data.tasks.map((x) => ({ id: x.id, label: x.title }));
    case 'project':
      return data.projects.map((x) => ({ id: x.id, label: x.name }));
    case 'note':
      return data.notes.map((x) => ({ id: x.id, label: x.title || x.id }));
    case 'goal':
      return data.goals.map((x) => ({ id: x.id, label: x.title }));
    case 'recurring_task':
      return data.recurringTasks.map((x) => ({ id: x.id, label: x.title }));
  }
}

export interface MemorySettingsPanelViewProps {
  data: AppData;
  onToggleEnabled: (enabled: boolean) => void;
  onCreateMemory: Actions['addMemory'];
  onUpdateMemory: Actions['updateMemory'];
  onApproveMemory: Actions['approveMemory'];
  onRejectMemory: Actions['rejectMemory'];
  onArchiveMemory: Actions['archiveMemory'];
  onRestoreMemory: Actions['restoreMemory'];
  onDeleteMemory: Actions['deleteMemory'];
  onClearAllMemories: Actions['clearAllMemories'];
  onConfirm: (opts: ConfirmOptions) => Promise<{ ok: boolean; checked: boolean }>;
  onToast: { success: (m: string) => void; error: (m: string) => void; info: (m: string) => void };
}

export function MemorySettingsPanelView({
  data,
  onToggleEnabled,
  onCreateMemory,
  onUpdateMemory,
  onApproveMemory,
  onRejectMemory,
  onArchiveMemory,
  onRestoreMemory,
  onDeleteMemory,
  onClearAllMemories,
  onConfirm,
  onToast,
}: MemorySettingsPanelViewProps) {
  const { t } = useLang();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<MemoryFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  const stats = useMemo(() => getMemoryStats(data), [data]);

  const availableCategories = useMemo(() => {
    const custom = new Set<string>();
    for (const m of data.memories ?? []) {
      if (!BUILT_IN_SET.has(m.category)) custom.add(m.category);
    }
    return [...BUILT_IN_MEMORY_CATEGORIES, ...[...custom].sort()];
  }, [data.memories]);

  const filteredMemories = useMemo(() => {
    if (!stats.profileAllowed) return [];
    return searchMemories(data, {
      mode: 'management',
      query,
      status: statusFilter,
      category: categoryFilter,
    });
  }, [data, stats.profileAllowed, query, statusFilter, categoryFilter]);

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (memory: Memory) => {
    setForm({
      mode: 'edit',
      editingId: memory.id,
      title: memory.title,
      category: memory.category,
      content: memory.content,
      tagsText: memory.tags.join(', '),
      entityKind: memory.entityRef?.kind ?? '',
      entityId: memory.entityRef?.id ?? '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveModal = () => {
    setFormError(null);
    const tags = form.tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const entityRef: MemoryEntityRef | null =
      form.entityKind && form.entityId ? { kind: form.entityKind, id: form.entityId } : null;

    try {
      if (form.mode === 'create') {
        onCreateMemory({
          title: form.title,
          content: form.content,
          category: form.category,
          tags,
          entityRef,
          origin: 'settings',
        });
        onToast.success(t('settings.memory.toast.created'));
      } else if (form.editingId) {
        onUpdateMemory(form.editingId, {
          title: form.title,
          content: form.content,
          category: form.category,
          tags,
          entityRef,
        });
        onToast.success(t('settings.memory.toast.updated'));
      }
      setModalOpen(false);
    } catch (err) {
      if (err instanceof MemoryServiceError && err.code === 'MEMORY_SECRET_REJECTED') {
        setFormError(t('settings.memory.error.secretRejected'));
      } else if (err instanceof Error) {
        setFormError(err.message || t('settings.memory.error.validationFailed'));
      } else {
        setFormError(t('settings.memory.error.validationFailed'));
      }
    }
  };

  const handleApprove = (id: string) => {
    try {
      onApproveMemory(id);
      onToast.success(t('settings.memory.toast.approved'));
    } catch (err) {
      onToast.error((err as Error).message);
    }
  };

  const handleReject = (id: string) => {
    try {
      onRejectMemory(id);
      onToast.info(t('settings.memory.toast.rejected'));
    } catch (err) {
      onToast.error((err as Error).message);
    }
  };

  const handleArchive = (id: string) => {
    try {
      onArchiveMemory(id);
      onToast.info(t('settings.memory.toast.archived'));
    } catch (err) {
      onToast.error((err as Error).message);
    }
  };

  const handleRestore = (id: string) => {
    try {
      onRestoreMemory(id);
      onToast.success(t('settings.memory.toast.restored'));
    } catch (err) {
      onToast.error((err as Error).message);
    }
  };

  const handleDelete = async (memory: Memory) => {
    const res = await onConfirm({
      title: t('settings.memory.deleteConfirmTitle'),
      body: t('settings.memory.deleteConfirmBody'),
      confirmLabel: t('settings.memory.delete'),
      tone: 'danger',
    });
    if (!res.ok) return;
    try {
      onDeleteMemory(memory.id);
      onToast.info(t('settings.memory.toast.deleted'));
    } catch (err) {
      onToast.error((err as Error).message);
    }
  };

  const handleClearAll = async () => {
    const res = await onConfirm({
      title: t('settings.memory.clearAllConfirmTitle'),
      body: t('settings.memory.clearAllConfirmBody', { count: stats.totalStored }),
      confirmLabel: t('settings.memory.clearAllButton'),
      tone: 'danger',
    });
    if (!res.ok) return;
    try {
      onClearAllMemories();
      onToast.info(t('settings.memory.toast.cleared'));
    } catch (err) {
      onToast.error((err as Error).message);
    }
  };

  const hasActiveFilters = query.trim().length > 0 || statusFilter !== 'all' || categoryFilter !== 'all';
  const entityOptions = form.entityKind ? getEntityOptions(form.entityKind, data) : [];

  return (
    <Panel
      id="settings-memory"
      label={t('settings.memory.eyebrow')}
      title={t('settings.memory.title')}
      className="settings-panel settings-panel--wide"
    >
      <p className="profile-desc">{t('settings.memory.desc')}</p>

      {!stats.profileAllowed ? (
        <div className="memory-locked" data-testid="memory-profile-locked">
          <Lock size={18} aria-hidden />
          <div>
            <h3>{t('settings.memory.lockedTitle')}</h3>
            <p>{t('settings.memory.lockedDesc')}</p>
            {stats.totalStored > 0 && (
              <p className="memory-locked__hint">
                {t('settings.memory.lockedStoredHint', { count: stats.totalStored })}
              </p>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="storage-note" data-testid="memory-storage-notice">
            <HardDrive size={18} aria-hidden />
            <p>{t('settings.memory.storageNotice')}</p>
          </div>

          <dl className="counts memory-stats" data-testid="memory-status-grid">
            <div>
              <dt>{t('settings.memory.systemStatus')}</dt>
              <dd className={cx('memory-stats__state', stats.enabled ? 'is-on' : 'is-off')}>
                {stats.enabled ? t('settings.memory.statusEnabled') : t('settings.memory.statusDisabled')}
              </dd>
            </div>
            <div>
              <dt>{t('settings.memory.statActive')}</dt>
              <dd className="mono">{stats.active}</dd>
            </div>
            <div>
              <dt>{t('settings.memory.statPending')}</dt>
              <dd className="mono">{stats.pendingReview}</dd>
            </div>
            <div>
              <dt>{t('settings.memory.statArchived')}</dt>
              <dd className="mono">{stats.archived}</dd>
            </div>
          </dl>

          <button
            type="button"
            className="setting-row setting-row--switch"
            role="switch"
            aria-checked={stats.enabled}
            onClick={() => onToggleEnabled(!stats.enabled)}
            data-testid="memory-enabled-switch"
          >
            <span className="setting-row__icon">
              <Brain size={16} aria-hidden />
            </span>
            <span className="setting-row__text">
              <span className="setting-row__label">{t('settings.memory.enabledLabel')}</span>
              <span className="setting-row__desc">{t('settings.memory.enabledDesc')}</span>
            </span>
            <span className="switch" aria-hidden />
          </button>

          {!stats.enabled && (
            <div className="memory-paused-banner" role="status" data-testid="memory-disabled-banner">
              <AlertTriangle size={15} aria-hidden />
              <span>{t('settings.memory.disabledBanner')}</span>
            </div>
          )}

          <div className="memory-toolbar">
            <div className="memory-search">
              <Search size={15} aria-hidden />
              <input
                type="search"
                className="input memory-search__input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('settings.memory.searchPlaceholder')}
                aria-label={t('settings.memory.searchPlaceholder')}
                data-testid="memory-search-input"
              />
              {query && (
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  onClick={() => setQuery('')}
                  aria-label={t('settings.memory.clearSearch')}
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <select
              className="input memory-toolbar__select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | MemoryCategory)}
              aria-label={t('settings.memory.modal.categoryLabel')}
              data-testid="memory-category-filter"
            >
              <option value="all">{t('settings.memory.categoryAll')}</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {categoryLabel(cat, t)}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn btn--primary"
              onClick={openCreateModal}
              disabled={!stats.enabled}
              data-testid="memory-create-btn"
            >
              <Plus size={15} aria-hidden /> {t('settings.memory.newMemory')}
            </button>
          </div>

          <div className="memory-status-tabs">
            <Segmented<StatusFilter>
              label={t('settings.memory.systemStatus')}
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: t('settings.memory.filterAll') },
                { value: 'active', label: t('settings.memory.filterActive') },
                { value: 'pending_review', label: t('settings.memory.filterPending') },
                { value: 'archived', label: t('settings.memory.filterArchived') },
              ]}
            />
          </div>

          {stats.totalStored === 0 ? (
            <div className="memory-empty" data-testid="memory-empty-state">
              <Brain size={22} aria-hidden />
              <h3>{t('settings.memory.emptyTitle')}</h3>
              <p>{t('settings.memory.emptyDesc')}</p>
            </div>
          ) : filteredMemories.length === 0 ? (
            <div className="memory-empty" data-testid="memory-no-matches">
              <h3>{t('settings.memory.noMatchesTitle')}</h3>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setQuery('');
                    setStatusFilter('all');
                    setCategoryFilter('all');
                  }}
                >
                  {t('settings.memory.clearFilters')}
                </button>
              )}
            </div>
          ) : (
            <ul className="memory-list" data-testid="memory-list">
              {filteredMemories.map((memory) => {
                const entityInfo = memory.entityRef ? resolveEntityLabel(memory.entityRef, data, t) : null;
                return (
                  <li
                    key={memory.id}
                    className={cx('memory-card', `memory-card--${memory.status}`)}
                    data-testid={`memory-card-${memory.id}`}
                  >
                    <div className="memory-card__head">
                      <div className="memory-card__titles">
                        <h3 className="memory-card__title">{memory.title}</h3>
                        <div className="memory-card__badges">
                          <span className={cx('memory-badge', `memory-badge--${memory.status}`)}>
                            {memory.status === 'active'
                              ? t('settings.memory.filterActive')
                              : memory.status === 'pending_review'
                                ? t('settings.memory.filterPending')
                                : t('settings.memory.filterArchived')}
                          </span>
                          <span className="memory-badge memory-badge--category">
                            {categoryLabel(memory.category, t)}
                          </span>
                          <span className="memory-badge memory-badge--source">
                            {memory.source.kind === 'assistant_suggestion' ? (
                              <>
                                <Sparkles size={11} aria-hidden /> {t('settings.memory.sourceAssistant')}
                              </>
                            ) : (
                              <>
                                <User size={11} aria-hidden /> {t('settings.memory.sourceUser')}
                              </>
                            )}
                          </span>
                        </div>
                      </div>
                      <div className="memory-card__actions">
                        {memory.status === 'pending_review' && (
                          <>
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              onClick={() => handleApprove(memory.id)}
                              data-testid="memory-approve-btn"
                            >
                              <Check size={14} aria-hidden /> {t('settings.memory.approve')}
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => handleReject(memory.id)}
                              data-testid="memory-reject-btn"
                            >
                              <X size={14} aria-hidden /> {t('settings.memory.reject')}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => openEditModal(memory)}
                          aria-label={t('settings.memory.edit')}
                          title={t('settings.memory.edit')}
                        >
                          <Edit3 size={14} aria-hidden />
                        </button>
                        {memory.status === 'active' && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleArchive(memory.id)}
                            aria-label={t('settings.memory.archive')}
                            title={t('settings.memory.archive')}
                          >
                            <Archive size={14} aria-hidden />
                          </button>
                        )}
                        {memory.status === 'archived' && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleRestore(memory.id)}
                            aria-label={t('settings.memory.restore')}
                            title={t('settings.memory.restore')}
                          >
                            <RotateCcw size={14} aria-hidden />
                          </button>
                        )}
                        {memory.status !== 'pending_review' && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm memory-card__delete-btn"
                            onClick={() => handleDelete(memory)}
                            aria-label={t('settings.memory.delete')}
                            title={t('settings.memory.delete')}
                          >
                            <Trash2 size={14} aria-hidden />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="memory-card__content">{memory.content}</p>

                    <div className="memory-card__meta">
                      {memory.tags.length > 0 && (
                        <div className="memory-card__tags">
                          {memory.tags.map((tag) => (
                            <span key={tag} className="memory-tag">
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                      {entityInfo && (
                        <span className="memory-card__entity">
                          <Link2 size={12} aria-hidden /> {t('settings.memory.linkedEntity')}:{' '}
                          <strong>
                            {entityInfo.kindLabel} — {entityInfo.name}
                          </strong>
                        </span>
                      )}
                      <span className="memory-card__date">
                        {t('settings.memory.updatedAt')}: {formatDateTime(memory.updatedAt)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="danger-zone" data-testid="memory-danger-zone">
            <div>
              <h3>
                <AlertTriangle size={16} aria-hidden /> {t('settings.memory.clearAllTitle')}
              </h3>
              <p>{t('settings.memory.clearAllDesc')}</p>
            </div>
            <button
              type="button"
              className="btn btn--danger"
              onClick={handleClearAll}
              disabled={stats.totalStored === 0}
              data-testid="memory-clear-all-btn"
            >
              <Trash2 size={15} aria-hidden /> {t('settings.memory.clearAllButton')}
            </button>
          </div>
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          form.mode === 'create'
            ? t('settings.memory.modal.createTitle')
            : t('settings.memory.modal.editTitle')
        }
        eyebrow={t('settings.memory.eyebrow')}
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setModalOpen(false)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={handleSaveModal}
              data-testid="memory-modal-save"
            >
              {form.mode === 'create'
                ? t('settings.memory.modal.saveCreate')
                : t('settings.memory.modal.saveEdit')}
            </button>
          </>
        }
      >
        <div className="memory-form">
          {formError && (
            <div className="import-errors" role="alert" data-testid="memory-form-error">
              <AlertTriangle size={16} aria-hidden />
              <span>{formError}</span>
            </div>
          )}

          <label className="field">
            <span className="field__label">{t('settings.memory.modal.titleLabel')}</span>
            <input
              type="text"
              className="input"
              maxLength={MAX_MEMORY_TITLE_LENGTH}
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder={t('settings.memory.modal.titlePlaceholder')}
            />
          </label>

          <label className="field">
            <span className="field__label">{t('settings.memory.modal.categoryLabel')}</span>
            <select
              className="input"
              value={form.category}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as MemoryCategory }))}
            >
              {BUILT_IN_MEMORY_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {categoryLabel(cat, t)}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field__label">
              {t('settings.memory.modal.contentLabel')}{' '}
              <span className="muted mono">
                ({form.content.length}/{MAX_MEMORY_CONTENT_LENGTH})
              </span>
            </span>
            <textarea
              className="input memory-form__textarea"
              rows={4}
              maxLength={MAX_MEMORY_CONTENT_LENGTH}
              value={form.content}
              onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
              placeholder={t('settings.memory.modal.contentPlaceholder')}
            />
          </label>

          <label className="field">
            <span className="field__label">{t('settings.memory.modal.tagsLabel')}</span>
            <input
              type="text"
              className="input"
              value={form.tagsText}
              onChange={(e) => setForm((f) => ({ ...f, tagsText: e.target.value }))}
              placeholder={t('settings.memory.modal.tagsPlaceholder')}
            />
          </label>

          <div className="memory-form__entity-row">
            <label className="field">
              <span className="field__label">{t('settings.memory.modal.entityKindLabel')}</span>
              <select
                className="input"
                value={form.entityKind}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    entityKind: e.target.value as '' | MemoryEntityKind,
                    entityId: '',
                  }))
                }
              >
                <option value="">{t('settings.memory.modal.entityNone')}</option>
                <option value="task">{t('settings.memory.modal.entityTask')}</option>
                <option value="project">{t('settings.memory.modal.entityProject')}</option>
                <option value="note">{t('settings.memory.modal.entityNote')}</option>
                <option value="goal">{t('settings.memory.modal.entityGoal')}</option>
                <option value="recurring_task">{t('settings.memory.modal.entityRecurring')}</option>
              </select>
            </label>

            {form.entityKind && (
              <label className="field">
                <span className="field__label">{t('settings.memory.modal.entityItemLabel')}</span>
                <select
                  className="input"
                  value={form.entityId}
                  onChange={(e) => setForm((f) => ({ ...f, entityId: e.target.value }))}
                >
                  <option value="">{t('settings.memory.modal.entityItemLabel')}</option>
                  {entityOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      </Modal>
    </Panel>
  );
}

export default function MemorySettingsPanel() {
  const { data, actions } = useStore();
  const toast = useToast();
  const confirm = useConfirm();

  return (
    <MemorySettingsPanelView
      data={data}
      onToggleEnabled={(memoryEnabled) => actions.updateSettings({ memoryEnabled })}
      onCreateMemory={actions.addMemory}
      onUpdateMemory={actions.updateMemory}
      onApproveMemory={actions.approveMemory}
      onRejectMemory={actions.rejectMemory}
      onArchiveMemory={actions.archiveMemory}
      onRestoreMemory={actions.restoreMemory}
      onDeleteMemory={actions.deleteMemory}
      onClearAllMemories={actions.clearAllMemories}
      onConfirm={confirm}
      onToast={toast}
    />
  );
}
