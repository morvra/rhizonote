import { Note } from '../types';
import { extractLinks } from './markdown';

// Link index: outgoing links per note, backlinks per title, title -> note.
// Rebuilt only when the note set signature changes; the note being
// edited updates its own entry in place.
export interface LinkIndex {
  linksById: Map<string, string[]>;
  backlinkIdsByTitle: Map<string, string[]>;
  noteByTitle: Map<string, Note>;
  noteById: Map<string, Note>;
}

let cached: { signature: string; index: LinkIndex } | null = null;

function signatureOf(notes: Note[]): string {
  let max = 0;
  let total = 0;
  for (const n of notes) {
    if (n.updatedAt > max) max = n.updatedAt;
    total += n.content.length;
  }
  return `${notes.length}:${max}:${total}`;
}

export function getLinkIndex(allNotes: Note[], currentId?: string, currentContent?: string): LinkIndex {
  const active = allNotes.filter(n => !n.deletedAt);
  const signature = signatureOf(active);
  if (!cached || cached.signature !== signature) {
    const index: LinkIndex = {
      linksById: new Map(),
      backlinkIdsByTitle: new Map(),
      noteByTitle: new Map(),
      noteById: new Map(),
    };
    for (const n of active) {
      index.noteByTitle.set(n.title, n);
      index.noteById.set(n.id, n);
      const links = extractLinks(n.id === currentId && currentContent !== undefined ? currentContent : n.content);
      index.linksById.set(n.id, links);
      for (const title of new Set(links)) {
        const arr = index.backlinkIdsByTitle.get(title) || [];
        if (!arr.includes(n.id)) arr.push(n.id);
        index.backlinkIdsByTitle.set(title, arr);
      }
    }
    cached = { signature, index };
  } else if (currentId && currentContent !== undefined) {
    // Editing: refresh only this note's entry.
    const index = cached.index;
    const old = index.linksById.get(currentId) || [];
    const links = extractLinks(currentContent);
    if (old.join('\n') !== links.join('\n')) {
      for (const title of old) {
        const arr = index.backlinkIdsByTitle.get(title);
        if (arr) index.backlinkIdsByTitle.set(title, arr.filter(id => id !== currentId));
      }
      index.linksById.set(currentId, links);
      for (const title of links) {
        const arr = index.backlinkIdsByTitle.get(title) || [];
        if (!arr.includes(currentId)) arr.push(currentId);
        index.backlinkIdsByTitle.set(title, arr);
      }
    }
  }
  return cached.index;
}
