import { Note, SortDirection, SortField } from '../types';
import { noteMatches } from './searchLines';

export interface GridViewSettings {
  search?: string;
  sortField?: SortField;
  sortDirection?: SortDirection;
  showPublishedOnly?: boolean;
}

// The All Notes order: bookmarks pinned first (bookmark order), then
// the rest in the chosen sort, with search/published filters applied.
// Shared by GridView and by left/right note flipping.
export function orderedNotes(
  notes: Note[],
  settings: GridViewSettings,
  showPublishFeature: boolean,
): Note[] {
  const sortField = settings.sortField || 'updated';
  const sortDirection = settings.sortDirection || 'desc';
  let active = notes.filter(n => !n.deletedAt);
  if (showPublishFeature && settings.showPublishedOnly) {
    active = active.filter(n => n.isPublished);
  }
  if (settings.search) {
    active = active.filter(n => noteMatches(n.title || '', n.content || '', settings.search!));
  }
  const sorted = [...active].sort((a, b) => {
    let result = 0;
    if (sortField === 'updated') result = (a.updatedAt || 0) - (b.updatedAt || 0);
    else if (sortField === 'created') result = (a.createdAt || 0) - (b.createdAt || 0);
    else result = (a.title || '').localeCompare(b.title || '');
    return sortDirection === 'asc' ? result : -result;
  });
  const pinned = sorted.filter(n => n.isBookmarked)
    .sort((a, b) => (a.bookmarkOrder || 0) - (b.bookmarkOrder || 0));
  const rest = sorted.filter(n => !n.isBookmarked);
  return [...pinned, ...rest];
}
