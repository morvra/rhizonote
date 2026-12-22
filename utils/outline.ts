// Outline parsing and block moves for the outline mode.
export interface OutlineItem {
  line: number;        // start line index
  endLine: number;     // exclusive
  kind: 'heading' | 'list';
  level: number;       // heading level or list depth
  text: string;
  hasChildren: boolean;
  marker?: string;
}

export function parseOutline(content: string): OutlineItem[] {
  const lines = content.split('\n');
  const items: OutlineItem[] = [];
  lines.forEach((line, i) => {
    const h = line.match(/^(#{1,6})\s+(.*)/);
    if (h) {
      items.push({ line: i, endLine: lines.length, kind: 'heading', level: h[1].length, text: h[2], hasChildren: false });
      return;
    }
    const l = line.match(/^(\s*)([-*]|\d+[.)])\s+(.*)/);
    if (l) {
      items.push({ line: i, endLine: lines.length, kind: 'list', level: Math.floor(l[1].length / 2), text: l[3].replace(/^\[[ x]\]\s*/, ''), hasChildren: false, marker: l[2] });
    }
  });
  // Block ranges: heading until next heading of same/higher level;
  // list item until next item of same/shallower depth or a heading.
  items.forEach((item, idx) => {
    for (let j = item.line + 1; j < lines.length; j++) {
      const next = items.find(it => it.line === j);
      if (!next) continue;
      if (item.kind === 'heading' && next.kind === 'heading' && next.level <= item.level) { item.endLine = j; break; }
      if (item.kind === 'list' && (next.kind === 'heading' || next.level <= item.level)) { item.endLine = j; break; }
    }
    item.hasChildren = items.some((it, k) => k > idx && it.line < item.endLine);
  });
  return items;
}

// Move the block starting at fromLine to before targetLine, adjusting
// list indentation by depthDelta levels (headings keep their level).
export function moveOutlineBlock(content: string, fromLine: number, targetLine: number, depthDelta: number): string {
  const lines = content.split('\n');
  const items = parseOutline(content);
  const item = items.find(it => it.line === fromLine);
  if (!item) return content;
  if (targetLine >= item.line && targetLine < item.endLine) return content;
  let block = lines.slice(item.line, item.endLine);
  if (item.kind === 'heading' && depthDelta !== 0) {
    block = block.map(l => {
      const m = l.match(/^(#{1,6})(\s+.*)/);
      if (!m) return l;
      const level = Math.max(1, Math.min(6, m[1].length + depthDelta));
      return '#'.repeat(level) + m[2];
    });
  }
  if (item.kind === 'list' && depthDelta !== 0) {
    const shift = depthDelta * 2;
    block = block.map(l => {
      if (!l.trim()) return l;
      if (shift > 0) return ' '.repeat(shift) + l;
      const remove = Math.min(-shift, l.match(/^\s*/)?.[0].length || 0);
      return l.slice(remove);
    });
  }
  const rest = [...lines.slice(0, item.line), ...lines.slice(item.endLine)];
  let insertAt = targetLine > item.line ? targetLine - (item.endLine - item.line) : targetLine;
  insertAt = Math.max(0, Math.min(insertAt, rest.length));
  const moved = [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
  return renumberLists(moved).join('\n');
}

// Renumber consecutive numbered-list items at each indent level,
// keeping each group's starting number.
function renumberLists(lines: string[]): string[] {
  const counters = new Map<number, number>();
  return lines.map(line => {
    const m = line.match(/^(\s*)(\d+)([.)])(\s+.*)$/);
    if (!m) {
      if (line.trim()) counters.clear();
      return line;
    }
    const indent = m[1].length;
    for (const key of [...counters.keys()]) if (key > indent) counters.delete(key);
    const next = counters.has(indent) ? counters.get(indent)! + 1 : parseInt(m[2], 10);
    counters.set(indent, next);
    return `${m[1]}${next}${m[3]}${m[4]}`;
  });
}
