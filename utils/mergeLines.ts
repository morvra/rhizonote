// Three-way merge that preserves line positions (diff3-style).
// Segments between lines common to base and each side are resolved:
// one side unchanged -> take the other; both changed -> keep both
// (identical lines deduped, timestamped memo lines sorted by time).
function lcsMatches(a: string[], b: string[]): Map<number, number> {
  const n = a.length, m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const matches = new Map<number, number>();
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { matches.set(i, j); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return matches;
}

const timeOf = (l: string) => l.match(/^- (\d{2}:\d{2})\b/)?.[1] ?? null;

export function mergeLines(base: string, local: string, remote: string): string {
  if (local === remote) return local;
  if (local === base) return remote;
  if (remote === base) return local;
  const baseLines = base.split('\n');
  const localLines = local.split('\n');
  const remoteLines = remote.split('\n');
  const matchLocal = lcsMatches(baseLines, localLines);
  const matchRemote = lcsMatches(baseLines, remoteLines);
  const out: string[] = [];
  let bi = 0, li = 0, ri = 0;
  const emitSegment = (bSeg: string[], lSeg: string[], rSeg: string[]) => {
    const eq = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);
    if (eq(lSeg, bSeg)) { out.push(...rSeg); return; }
    if (eq(rSeg, bSeg)) { out.push(...lSeg); return; }
    if (eq(lSeg, rSeg)) { out.push(...lSeg); return; }
    const both = [...lSeg];
    for (const line of rSeg) if (!both.includes(line)) both.push(line);
    if (both.every(l => l.trim() === '' || timeOf(l))) {
      both.sort((a, b) => (timeOf(a) || '').localeCompare(timeOf(b) || ''));
    }
    out.push(...both);
  };
  while (bi < baseLines.length) {
    if (matchLocal.has(bi) && matchRemote.has(bi)) {
      emitSegment(baseLines.slice(bi, bi), localLines.slice(li, matchLocal.get(bi)), remoteLines.slice(ri, matchRemote.get(bi)));
      out.push(baseLines[bi]);
      li = matchLocal.get(bi)! + 1;
      ri = matchRemote.get(bi)! + 1;
      bi++;
    } else {
      // Base line removed/changed on at least one side: collect segment
      // until the next anchor common to both.
      let bj = bi;
      while (bj < baseLines.length && !(matchLocal.has(bj) && matchRemote.has(bj))) bj++;
      const lEnd = bj < baseLines.length ? matchLocal.get(bj)! : localLines.length;
      const rEnd = bj < baseLines.length ? matchRemote.get(bj)! : remoteLines.length;
      emitSegment(baseLines.slice(bi, bj), localLines.slice(li, lEnd), remoteLines.slice(ri, rEnd));
      bi = bj; li = lEnd; ri = rEnd;
    }
  }
  emitSegment([], localLines.slice(li), remoteLines.slice(ri));
  return out.join('\n');
}
