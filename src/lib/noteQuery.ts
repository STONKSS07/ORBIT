import type { Note } from '../data/types';

export type Sort = 'recent' | 'title' | 'created';

export function searchNotes(notes: Note[], q: string, tag: string | null, sort: Sort = 'recent'): Note[] {
  const query = q.trim().toLowerCase();
  return notes
    .filter((n) => (!tag || n.tags.includes(tag)) && (!query || n.title.toLowerCase().includes(query) || n.content.toLowerCase().includes(query) || n.tags.some((t) => t.includes(query))))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sort === 'title') return (a.title || '\uffff').localeCompare(b.title || '\uffff');
      if (sort === 'created') return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });
}

