import { describe, expect, it } from 'vitest';
import {
  getEditorSession,
  registerEditorMount,
  saveEditorSessionScroll,
  saveEditorSessionState,
  unregisterEditorMount,
} from './editorSession';

describe('editorSession', () => {
  it('restores only when the document still matches', () => {
    saveEditorSessionState('n1', 'hello', { doc: 'hello' });
    expect(getEditorSession('n1', 'hello')?.stateJson).toEqual({ doc: 'hello' });
    expect(getEditorSession('n1', 'hello!')).toBeNull();
    expect(getEditorSession('missing', 'hello')).toBeNull();
  });

  it('merges state and scroll saved separately for the same document', () => {
    saveEditorSessionScroll('n2', 'body', 320);
    saveEditorSessionState('n2', 'body', { doc: 'body' });
    const session = getEditorSession('n2', 'body');
    expect(session?.scrollTop).toBe(320);
    expect(session?.stateJson).toEqual({ doc: 'body' });

    saveEditorSessionScroll('n2', 'changed', 10);
    expect(getEditorSession('n2', 'changed')?.stateJson).toBeNull();
  });

  it('flags duplicate mounts of the same note', () => {
    expect(registerEditorMount('n3')).toBe(false);
    expect(registerEditorMount('n3')).toBe(true);
    unregisterEditorMount('n3');
    unregisterEditorMount('n3');
    expect(registerEditorMount('n3')).toBe(false);
    unregisterEditorMount('n3');
  });
});
