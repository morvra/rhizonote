// An empty body never wins over a non-empty one, regardless of
// timestamps or unsynced state: an empty note overwriting content
// is the one sync accident that loses data silently.
export function emptySide(localContent: string, remoteContent: string): 'local' | 'remote' | null {
  const localEmpty = localContent.trim() === '';
  const remoteEmpty = remoteContent.trim() === '';
  if (localEmpty && !remoteEmpty) return 'local';
  if (remoteEmpty && !localEmpty) return 'remote';
  return null;
}
