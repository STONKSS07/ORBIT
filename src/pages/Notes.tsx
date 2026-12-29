import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Eye, NotebookPen, PenLine, Pin, PinOff, Plus, Search, SearchX, Tag, Trash2, X } from 'lucide-react';
import { useStore } from '../data/store';
import { useConfirm } from '../components/Confirm';
import { useToast } from '../components/Toast';
import { EmptyState, Segmented } from '../components/ui';
import { formatDateTime, timeAgo } from '../lib/date';
import { cx } from '../lib/id';
import { navigate } from '../lib/router';
import { Markdown, toggleChecklistLine } from '../lib/markdown';
import type { Note } from '../data/types';
import { searchNotes, type Sort } from '../lib/noteQuery';
import { useLang } from '../lib/i18n';

function excerpt(n: Note, q: string, t: (key: string) => string) {
  const text = n.content.replace(/[#*`>[\]]/g, '').replace(/\s+/g, ' ').trim();
  const query = q.trim().toLowerCase();
  if (query) {
    const idx = text.toLowerCase().indexOf(query);
    if (idx > 40) return '…' + text.slice(idx - 30, idx + 90);
  }
  return text.slice(0, 120) || t('notes.excerpt.empty');
}

function Highlight({ text, q }: { text: string; q: string }) {
  const query = q.trim();
  if (!query) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}

export default function Notes({ param }: { param: string | null }) {
  const { data, actions } = useStore();
  const { t, lang } = useLang();
  const isPt = lang === 'pt-MZ';
  const [q, setQ] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('recent');
  const selected = param ? data.notes.find((n) => n.id === param) : undefined;

  const list = useMemo(() => searchNotes(data.notes, q, tag, sort), [data.notes, q, tag, sort]);
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    data.notes.forEach((n) => n.tags.forEach((tg) => m.set(tg, (m.get(tg) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [data.notes]);

  const create = () => {
    const n = actions.addNote({ tags: tag ? [tag] : [] });
    navigate('notes', n.id);
  };

  const smartFull = t('tasks.sortSmart');
  const newestFull = t('tasks.sortNewest');
  const titleFull = t('tasks.sortTitleAZ');
  const smartLabel = smartFull.replace(/^[^:]+:\s*/, '');
  const newestLabel = newestFull.replace(/^[^:]+:\s*/, '');
  const countWord = (list.length === 1 ? t('notes.notesCount') : t('notes.notesCount_plural')).replace(/\{\{?count\}?\}\s*/g, '').trim();
  const searchLabel = isPt ? t('notes.search.placeholder') : 'Search notes';
  const tagGroupLabel = isPt ? 'Filtrar por etiqueta' : 'Filter by tag';

  return (
    <div className={cx('page page--notes', selected && 'has-selection')}>
      <div className="nt-ambient" aria-hidden="true" />
      <aside className="notes-side" aria-label={t('pages.notes.title')}>
        <div className="notes-side__head">
          <div>
            <div className="eyebrow nt-eyebrow">
              04 · {t('pages.notes.title')}
            </div>
            <h1 className="page-title page-title--sm">{t('pages.notes.title')}</h1>
          </div>
          <button className="btn btn--primary btn--sm nt-btn-primary" onClick={create}>
            <Plus size={15} strokeWidth={2.4} /> {t('notes.new')}
          </button>
        </div>
        <div className="search-field nt-search">
          <Search size={16} aria-hidden />
          <input className="search-field__input" type="search" placeholder={t('notes.search.placeholder')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={searchLabel} />
          {q && (
            <button className="icon-btn icon-btn--sm" onClick={() => setQ('')} aria-label={t('notes.clearSearch')}>
              <X size={14} />
            </button>
          )}
        </div>
        {tags.length > 0 && (
          <div className="tag-filter" role="group" aria-label={tagGroupLabel}>
            <button className={cx('tag', !tag && 'is-active')} onClick={() => setTag(null)} aria-pressed={!tag}>
              {t('notes.all')}
            </button>
            {tags.map(([tg, c]) => (
              <button key={tg} className={cx('tag', tag === tg && 'is-active')} onClick={() => setTag(tag === tg ? null : tg)} aria-pressed={tag === tg}>
                #{tg} <span className="mono">{c}</span>
              </button>
            ))}
          </div>
        )}
        <div className="notes-side__sort">
          <span className="nt-count muted">
            <span className="mono">{list.length}</span> {countWord}
          </span>
          <Segmented<Sort>
            size="sm"
            label={t('tasks.sortTasks')}
            value={sort}
            onChange={setSort}
            options={[
              { value: 'recent', label: smartLabel, title: smartFull },
              { value: 'created', label: newestLabel, title: newestFull },
              { value: 'title', label: 'A–Z', title: titleFull },
            ]}
          />
        </div>
        <div className="notes-side__body">
          {data.notes.length === 0 ? (
            <EmptyState
              compact
              className="nt-empty-side"
              icon={<NotebookPen size={18} />}
              title={t('notes.noNotesYet')}
              body={t('notes.emptyState.body')}
              action={
                <button className="btn btn--ghost btn--sm nt-btn-glass" onClick={create}>
                  <Plus size={14} /> {t('notes.newNote')}
                </button>
              }
            />
          ) : list.length === 0 ? (
            <EmptyState compact className="nt-empty-side" icon={<SearchX size={18} />} title={t('notes.noNotesMatch')} />
          ) : (
            <ul className="note-list">
              {list.map((n) => (
                <li key={n.id}>
                  <a href={`#/notes/${n.id}`} className={cx('note-item', n.id === param && 'is-active')} aria-current={n.id === param ? 'true' : undefined}>
                    <span className="note-item__title">
                      {n.pinned && <Pin size={12} className="note-item__pin" aria-label={t('notes.pinned')} />}
                      <Highlight text={n.title || t('notes.newNote')} q={q} />
                    </span>
                    <span className="note-item__excerpt">
                      <Highlight text={excerpt(n, q, t)} q={q} />
                    </span>
                    <span className="note-item__meta">
                      <span className="mono">{timeAgo(n.updatedAt)}</span>
                      {n.tags.slice(0, 3).map((tg) => (
                        <span key={tg} className="note-item__tag">
                          #{tg}
                        </span>
                      ))}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
      <section className="notes-main" aria-label={t('notes.editor.ariaLabel')}>
        {selected ? (
          <NoteEditor key={selected.id} note={selected} />
        ) : param ? (
          <EmptyState
            className="nt-empty-editor"
            icon={<NotebookPen size={22} />}
            title={t('notes.noteEditor.title')}
            body={t('notes.noteEditor.body')}
            action={
              <a href="#/notes" className="btn btn--ghost nt-btn-glass">
                {isPt ? 'Voltar às notas' : 'Back to notes'}
              </a>
            }
          />
        ) : (
          <EmptyState
            className="nt-empty-editor"
            icon={<PenLine size={22} />}
            title={t('notes.startNote')}
            body={t('notes.emptyEditor.body')}
            action={
              <button className="btn btn--primary nt-btn-primary nt-btn-primary--lg" onClick={create}>
                <Plus size={16} strokeWidth={2.4} /> {t('notes.emptyEditor.action')}
              </button>
            }
          />
        )}
      </section>
    </div>
  );
}

function NoteEditor({ note }: { note: Note }) {
  const { actions } = useStore();
  const { t, lang } = useLang();
  const isPt = lang === 'pt-MZ';
  const confirm = useConfirm();
  const toast = useToast();
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const [mode, setMode] = useState<'write' | 'read'>(note.content && note.title ? 'read' : 'write');
  const [tagDraft, setTagDraft] = useState('');
  const [dirty, setDirty] = useState(false);
  const timer = useRef<number>();
  const pending = useRef<{ title: string; content: string } | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const flush = () => {
    window.clearTimeout(timer.current);
    if (pending.current) {
      actions.updateNote(note.id, pending.current);
      pending.current = null;
      setDirty(false);
    }
  };

  const schedule = (next: { title: string; content: string }) => {
    pending.current = next;
    setDirty(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 450);
  };

  // Save any pending edit when switching notes or leaving the page.
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!note.title && !note.content) titleRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-grow textarea.
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(320, ta.scrollHeight)}px`;
  }, [content, mode]);

  const addTag = (raw: string) => {
    const tg = raw.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-').slice(0, 32);
    if (!tg || note.tags.includes(tg)) return setTagDraft('');
    actions.updateNote(note.id, { tags: [...note.tags, tg] });
    setTagDraft('');
  };
  const onTagKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(tagDraft);
    } else if (e.key === 'Backspace' && !tagDraft && note.tags.length) {
      actions.updateNote(note.id, { tags: note.tags.slice(0, -1) });
    }
  };

  const backLabel = isPt ? 'Voltar à lista de notas' : 'Back to notes list';
  const writeLabel = isPt ? 'Escrever' : 'Write';
  const readLabel = isPt ? 'Ler' : 'Read';
  const pinLabel = note.pinned ? (isPt ? 'Desafixar nota' : 'Unpin note') : (isPt ? 'Afixar nota' : 'Pin note');
  const deleteLabel = isPt ? 'Eliminar nota' : 'Delete note';
  const titleLabel = isPt ? 'Título da nota' : 'Note title';
  const contentLabel = isPt ? 'Conteúdo da nota' : 'Note content';
  const tagLabel = isPt ? 'Adicionar etiqueta' : 'Add tag';
  const tagPlaceholder = isPt ? 'Adicionar etiqueta…' : 'Add tag…';
  const savedLabel = isPt ? 'Guardado' : 'Saved';
  const modeGroupLabel = isPt ? 'Modo do editor' : 'Editor mode';

  const remove = async () => {
    const r = await confirm({
      title: t('notes.delete.title'),
      body: <>{t('notes.deleteConfirm', { title: note.title || t('notes.newNote') })}</>,
      confirmLabel: deleteLabel,
      tone: 'danger',
    });
    if (!r.ok) return;
    pending.current = null;
    window.clearTimeout(timer.current);
    actions.deleteNote(note.id);
    toast.success(isPt ? 'Nota eliminada' : 'Note deleted');
    navigate('notes');
  };

  const words = content.trim() ? content.trim().split(/\s+/).length : 0;

  return (
    <article className="editor">
      <div className="editor__bar">
        <a href="#/notes" className="icon-btn editor__back" aria-label={backLabel} onClick={flush}>
          <ArrowLeft size={18} />
        </a>
        <Segmented<'write' | 'read'>
          size="sm"
          label={modeGroupLabel}
          value={mode}
          onChange={(m) => {
            flush();
            setMode(m);
          }}
          options={[
            { value: 'write', label: <><PenLine size={13} aria-hidden /> {writeLabel}</> },
            { value: 'read', label: <><Eye size={13} aria-hidden /> {readLabel}</> },
          ]}
        />
        <span className={cx('editor__status mono', dirty && 'is-saving')} aria-live="polite">
          <span className="editor__status-dot" aria-hidden />
          {dirty ? t('shell.save.saving') : `${savedLabel} · ${timeAgo(note.updatedAt)}`}
        </span>
        <div className="editor__tools">
          <button className={cx('icon-btn', note.pinned && 'is-on')} onClick={() => actions.updateNote(note.id, { pinned: !note.pinned })} aria-pressed={note.pinned} aria-label={pinLabel} title={pinLabel}>
            {note.pinned ? <PinOff size={17} /> : <Pin size={17} />}
          </button>
          <button className="icon-btn icon-btn--danger" onClick={remove} aria-label={deleteLabel} title={deleteLabel}>
            <Trash2 size={17} />
          </button>
        </div>
      </div>
      <input
        ref={titleRef}
        className="editor__title"
        value={title}
        placeholder={t('forms.note.titlePlaceholder')}
        maxLength={300}
        aria-label={titleLabel}
        onChange={(e) => {
          setTitle(e.target.value);
          schedule({ title: e.target.value, content });
        }}
        onBlur={flush}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setMode('write');
            requestAnimationFrame(() => taRef.current?.focus());
          }
        }}
      />
      <div className="editor__tags">
        <Tag size={14} aria-hidden className="muted" />
        {note.tags.map((tg) => (
          <span key={tg} className="tag tag--chip">
            #{tg}
            <button onClick={() => actions.updateNote(note.id, { tags: note.tags.filter((x) => x !== tg) })} aria-label={t('notes.removeTag', { tag: tg })}>
              <X size={11} />
            </button>
          </span>
        ))}
        <input className="editor__tag-input" value={tagDraft} onChange={(e) => setTagDraft(e.target.value)} onKeyDown={onTagKey} onBlur={() => tagDraft && addTag(tagDraft)} placeholder={tagPlaceholder} aria-label={tagLabel} maxLength={32} />
      </div>
      {mode === 'write' ? (
        <textarea
          ref={taRef}
          className="editor__content"
          value={content}
          placeholder={t('forms.note.contentPlaceholder') + '\n\n' + t('forms.note.contentPlaceholderTip')}
          aria-label={contentLabel}
          onChange={(e) => {
            setContent(e.target.value);
            schedule({ title, content: e.target.value });
          }}
          onBlur={flush}
        />
      ) : (
        <div className="editor__preview" onDoubleClick={() => setMode('write')}>
          {content.trim() ? (
            <Markdown
              source={content}
              onToggleCheck={(idx) => {
                const next = toggleChecklistLine(content, idx);
                setContent(next);
                actions.updateNote(note.id, { content: next, title });
              }}
            />
          ) : (
            <p className="muted">{t('notes.emptyEditor.empty')}</p>
          )}
        </div>
      )}
      <footer className="editor__foot mono">
        <span>{t('forms.note.createdLabel')} {formatDateTime(note.createdAt)}</span>
        <span>{t('forms.note.modifiedLabel')} {formatDateTime(note.updatedAt)}</span>
        <span>{t('forms.note.wordCount', { count: words })}</span>
      </footer>
    </article>
  );
}
