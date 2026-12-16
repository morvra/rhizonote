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
