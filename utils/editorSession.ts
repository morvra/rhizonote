// Session-only (in-memory) per-note editor state: undo history, selection,
// and scroll position, restored when returning to a note in the same app
// session. Nothing is persisted across reloads, and a session is only
// restored when the note content still matches what it was saved against,
// so a sync from another device cannot resurrect a stale history.

export interface EditorSession {
  doc: string;
  /** EditorState.toJSON({ history: historyField }) output. */
  stateJson: unknown | null;
  scrollTop: number | null;
}

const MAX_SESSIONS = 50;
const sessions = new Map<string, EditorSession>();
const mountedCounts = new Map<string, number>();

function touch(noteId: string, session: EditorSession) {
  sessions.delete(noteId);
  sessions.set(noteId, session);
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest === undefined) break;
    sessions.delete(oldest);
  }
}

export function getEditorSession(noteId: string, doc: string): EditorSession | null {
  const session = sessions.get(noteId);
  if (!session || session.doc !== doc) return null;
  touch(noteId, session);
  return session;
}

export function saveEditorSessionState(noteId: string, doc: string, stateJson: unknown) {
  const existing = sessions.get(noteId);
  touch(noteId, {
    doc,
    stateJson,
    scrollTop: existing && existing.doc === doc ? existing.scrollTop : null,
  });
}

export function saveEditorSessionScroll(noteId: string, doc: string, scrollTop: number) {
  const existing = sessions.get(noteId);
  touch(noteId, {
    doc,
    stateJson: existing && existing.doc === doc ? existing.stateJson : null,
    scrollTop,
  });
}

/**
 * Track how many editors currently show a note. Returns true when another
 * editor already shows it (same note in both split panes); the duplicate
 * neither restores nor saves a session, so the two histories cannot fight.
 */
export function registerEditorMount(noteId: string): boolean {
  const count = mountedCounts.get(noteId) ?? 0;
  mountedCounts.set(noteId, count + 1);
  return count > 0;
}

export function unregisterEditorMount(noteId: string) {
  const count = (mountedCounts.get(noteId) ?? 1) - 1;
  if (count <= 0) mountedCounts.delete(noteId);
  else mountedCounts.set(noteId, count);
}
