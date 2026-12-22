import { Note } from '../types';
import { getLinkIndex } from './linkIndex';

export type LinkDirection = 'out' | 'in' | 'mutual';

export function computeRelated(allNotes: Note[], current: Note, content = current.content, title = current.title) {
  const index = getLinkIndex(allNotes, current.id, content);
  const noteByTitle = index.noteByTitle;
  const backlinkNotesFor = (t: string) => (index.backlinkIdsByTitle.get(t) || [])
    .map(id => index.noteById.get(id)).filter((n): n is Note => !!n);

  const rawLinks = index.linksById.get(current.id) || [];
  const outgoingNotes: Note[] = [];
  const seenIds = new Set<string>([current.id]);
  rawLinks.forEach(linkTitle => {
    const target = noteByTitle.get(linkTitle);
    if (target) {
      if (!seenIds.has(target.id)) { outgoingNotes.push(target); seenIds.add(target.id); }
    } else if (!outgoingNotes.some(n => n.title === linkTitle)) {
      const ghost: Note = {
        id: `ghost-${linkTitle}`, folderId: null, title: linkTitle,
        content: 'Missing Note', isGhost: true,
        updatedAt: Date.now(), createdAt: Date.now(), isBookmarked: false,
      };
      outgoingNotes.push(ghost);
      seenIds.add(ghost.id);
    }
  });

  const backlinkAll = backlinkNotesFor(title).filter(n => n.id !== current.id);
  const backlinkTitles = new Set(backlinkAll.map(n => n.title));
  const backlinkNotes = backlinkAll
    .filter(n => !seenIds.has(n.id))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const direct = [
    ...outgoingNotes.map(note => ({
      note,
      direction: (!note.isGhost && backlinkTitles.has(note.title) ? 'mutual' : 'out') as LinkDirection,
    })),
    ...backlinkNotes.map(note => ({ note, direction: 'in' as LinkDirection })),
  ];

  const hubs: Record<string, Note[]> = {};
  const directTitles = new Set(direct.map(d => d.note.title));
  const assignedTitles = new Set<string>();
  direct.forEach(({ note: neighbor }) => {
    const relatedNotes: Note[] = [];
    if (neighbor.isGhost) {
      relatedNotes.push(...backlinkNotesFor(neighbor.title).filter(n => n.id !== current.id));
    } else {
      (index.linksById.get(neighbor.id) || []).forEach(link => {
        if (link === title || link === neighbor.title) return;
        const target = noteByTitle.get(link);
        if (target && target.id !== current.id) relatedNotes.push(target);
      });
      relatedNotes.push(...backlinkNotesFor(neighbor.title).filter(n => n.id !== current.id && n.id !== neighbor.id));
    }
    if (relatedNotes.length > 0) {
      const unique = relatedNotes
        .filter(n => !n.isGhost && !directTitles.has(n.title) && !assignedTitles.has(n.title))
        .filter((n, i, self) => i === self.findIndex(s2 => s2.title === n.title))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      unique.forEach(n => assignedTitles.add(n.title));
      if (unique.length > 0) hubs[neighbor.title] = unique;
    }
  });

  return { direct, hubs };
}
