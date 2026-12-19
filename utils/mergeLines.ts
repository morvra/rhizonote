// Three-way line merge for append-style notes (daily memos).
// Lines added on either side survive; lines removed on one side and
// untouched on the other are removed. A line edited on both sides
// keeps both versions (added lines), so nothing is silently lost.
export function mergeLines(base: string, local: string, remote: string): string {
  if (local === remote) return local;
  if (local === base) return remote;
  if (remote === base) return local;
  const baseLines = base.split('\n');
  const count = (lines: string[]) => {
    const m = new Map<string, number>();
    lines.forEach(l => m.set(l, (m.get(l) || 0) + 1));
    return m;
  };
  const baseCount = count(baseLines);
  const localCount = count(local.split('\n'));
  const remoteCount = count(remote.split('\n'));
  const added = (side: Map<string, number>) => {
    const out: string[] = [];
    side.forEach((n, line) => {
      const extra = n - (baseCount.get(line) || 0);
      for (let i = 0; i < extra; i++) out.push(line);
    });
    return out;
  };
  const kept: string[] = [];
  const seen = new Map<string, number>();
  for (const line of baseLines) {
    const idx = (seen.get(line) || 0) + 1;
    seen.set(line, idx);
    const inLocal = idx <= (localCount.get(line) || 0);
    const inRemote = idx <= (remoteCount.get(line) || 0);
    if (inLocal && inRemote) kept.push(line);
  }
  const additions = [...added(localCount)];
  for (const line of added(remoteCount)) {
    const i = additions.indexOf(line);
    if (i >= 0) additions.splice(i, 1);
    else additions.push(line);
  }
  // Daily memo lines carry HH:MM; keep additions chronological.
  const timeOf = (l: string) => {
    const m = l.match(/^- (\d{2}:\d{2})\b/);
    return m ? m[1] : null;
  };
  if (additions.every(l => l.trim() === '' || timeOf(l))) {
    additions.sort((a, b) => (timeOf(a) || '').localeCompare(timeOf(b) || ''));
  }
  const body = [...kept];
  while (body.length && body[body.length - 1].trim() === '') body.pop();
  return [...body, ...additions.filter(l => l.trim() !== '')].join('\n') + '\n';
}
