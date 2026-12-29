// Line-level token scanning for the CodeMirror editor decorations.
// Pure functions so they can be unit-tested without a DOM.

export type EditorTokenType =
  | 'image'
  | 'wiki'
  | 'link'
  | 'url'
  | 'code'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'task';

export interface EditorToken {
  type: EditorTokenType;
  /** Offsets relative to the start of the line. */
  from: number;
  to: number;
  text: string;
  /** wiki link target */
  title?: string;
  /** image / link / bare URL target */
  url?: string;
  /** image alt text */
  alt?: string;
  /** task checkbox state */
  checked?: boolean;
}

const INLINE_REGEX =
  /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[\[([^\]]+)\]\]|\[([^\]]+)\]\(([^)\s]+)\)|`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*|https?:\/\/[^\s)]+/g;

const TASK_REGEX = /^(\s*)([-*]|\d+\.)\s+\[([ xX])\]/;

export function tokenizeLine(line: string): EditorToken[] {
  const tokens: EditorToken[] = [];

  const task = line.match(TASK_REGEX);
  if (task) {
    const bracketStart = task[0].length - 3;
    tokens.push({
      type: 'task',
      from: bracketStart,
      to: bracketStart + 3,
      text: line.slice(bracketStart, bracketStart + 3),
      checked: task[3].toLowerCase() === 'x',
    });
  }

  INLINE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_REGEX.exec(line)) !== null) {
    const [text, imgAlt, imgUrl, wikiTitle, linkText, linkUrl] = match;
    const from = match.index;
    const to = from + text.length;
    // Skip tokens overlapping the task checkbox (e.g. "[x]" reading as a link).
    if (tokens.some((t) => from < t.to && to > t.from)) continue;

    if (imgUrl !== undefined) {
      tokens.push({ type: 'image', from, to, text, alt: imgAlt, url: imgUrl });
    } else if (wikiTitle !== undefined) {
      tokens.push({ type: 'wiki', from, to, text, title: wikiTitle });
    } else if (linkUrl !== undefined) {
      tokens.push({ type: 'link', from, to, text, title: linkText, url: linkUrl });
    } else if (text.startsWith('`')) {
      tokens.push({ type: 'code', from, to, text });
    } else if (text.startsWith('**')) {
      tokens.push({ type: 'bold', from, to, text });
    } else if (text.startsWith('~~')) {
      tokens.push({ type: 'strike', from, to, text });
    } else if (text.startsWith('*')) {
      tokens.push({ type: 'italic', from, to, text });
    } else {
      tokens.push({ type: 'url', from, to, text, url: text });
    }
  }

  return tokens.sort((a, b) => a.from - b.from);
}

/** 0 when the line is not a heading, otherwise 1-6. */
export function headingLevel(line: string): number {
  const match = line.match(/^(#{1,6})\s/);
  return match ? match[1].length : 0;
}

export function isCodeFence(line: string): boolean {
  return line.trimStart().startsWith('```');
}

export interface ImageRowItem {
  url: string;
  alt: string;
  /** Set for linked images [![alt](src)](href). */
  href?: string;
}

const IMAGE_ROW_ITEM = /\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\]\(([^)\s]+)\)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/**
 * When the whole line is 2+ images (whitespace between allowed, linked
 * images included), return them in order; otherwise null. Mixed
 * text+image lines and single images return null.
 */
export function imageRowLine(line: string): ImageRowItem[] | null {
  const items: ImageRowItem[] = [];
  IMAGE_ROW_ITEM.lastIndex = 0;
  let match: RegExpExecArray | null;
  let lastEnd = 0;
  let covered = '';
  while ((match = IMAGE_ROW_ITEM.exec(line)) !== null) {
    covered += line.slice(lastEnd, match.index);
    lastEnd = match.index + match[0].length;
    if (match[3] !== undefined) items.push({ alt: match[1], url: match[2], href: match[3] });
    else items.push({ alt: match[4], url: match[5] });
  }
  covered += line.slice(lastEnd);
  if (items.length < 2 || covered.trim() !== '') return null;
  return items;
}

/** When the whole line is a single image, return its token; otherwise null. */
export function imageOnlyLine(line: string): EditorToken | null {
  const tokens = tokenizeLine(line).filter((t) => t.type === 'image');
  if (tokens.length !== 1) return null;
  const token = tokens[0];
  const rest = (line.slice(0, token.from) + line.slice(token.to)).trim();
  return rest === '' ? token : null;
}

/**
 * Cycle a line's marker: none -> list -> checkbox -> done -> none.
 * Returns the new line and how far the cursor shifts when it sits in
 * the content (callers clamp when the cursor is inside the marker).
 */
export function cycleListMarker(line: string): { line: string; cursorShift: number } {
  const taskMatch = line.match(/^(\s*)-\s\[([ x])\]\s(.*)$/);
  if (taskMatch) {
    const [, indent, mark, content] = taskMatch;
    if (mark !== 'x') return { line: `${indent}- [x] ${content}`, cursorShift: 0 };
    return { line: `${indent}${content}`, cursorShift: -6 };
  }
  const listMatch = line.match(/^(\s*)-\s(.*)$/);
  if (listMatch) {
    return { line: `${listMatch[1]}- [ ] ${listMatch[2]}`, cursorShift: 4 };
  }
  const indentMatch = line.match(/^(\s*)(.*)$/)!;
  return { line: `${indentMatch[1]}- ${indentMatch[2]}`, cursorShift: 2 };
}

/**
 * Toggle a task line's checkbox. Returns the new line and whether it
 * became completed, or null when the line has no checkbox.
 */
export function toggleTaskCheckbox(
  line: string,
): { line: string; completed: boolean } | null {
  const m = line.match(/^(\s*-\s)\[( |x|X)?\](.*)$/);
  if (!m) return null;
  const done = m[2] === 'x' || m[2] === 'X';
  return {
    line: `${m[1]}[${done ? ' ' : 'x'}]${m[3]}`,
    completed: !done,
  };
}

type MarkerState = 'none' | 'list' | 'checkbox' | 'done';

function markerState(line: string): MarkerState {
  if (/^\s*-\s\[(x|X)\]\s/.test(line)) return 'done';
  if (/^\s*-\s\[( |)\]\s/.test(line)) return 'checkbox';
  if (/^\s*-\s/.test(line)) return 'list';
  return 'none';
}

function setMarkerState(line: string, state: MarkerState): string {
  const m = line.match(/^(\s*)(?:-\s(?:\[(?: |x|X)?\]\s)?)?(.*)$/)!;
  const [, indent, content] = m;
  switch (state) {
    case 'list': return `${indent}- ${content}`;
    case 'checkbox': return `${indent}- [ ] ${content}`;
    case 'done': return `${indent}- [x] ${content}`;
    default: return `${indent}${content}`;
  }
}

/**
 * Cycle every line to the state after the first non-blank line's
 * state (none -> list -> checkbox -> done -> none). Blank lines are
 * left untouched.
 */
export function cycleLinesMarker(lines: string[]): string[] {
  const first = lines.find((l) => l.trim() !== '');
  if (first === undefined) return lines;
  const order: MarkerState[] = ['none', 'list', 'checkbox', 'done'];
  const next = order[(order.indexOf(markerState(first)) + 1) % order.length];
  return lines.map((l) => (l.trim() === '' ? l : setMarkerState(l, next)));
}

/**
 * Merge lines into one paragraph: the first line stays as-is, the
 * rest lose their indent and list/task markers, blank lines drop
 * out, and everything joins with no separator.
 */
export function mergeLines(lines: string[]): string {
  if (!lines.length) return '';
  const rest = lines
    .slice(1)
    .filter((l) => l.trim() !== '')
    .map((l) => l.replace(/^\s*(?:[-*+]\s(?:\[(?: |x|X)?\]\s)?|\d+[.)]\s)?/, ''));
  return lines[0] + rest.join('');
}
