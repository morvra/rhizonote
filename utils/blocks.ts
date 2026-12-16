// Block ranges for folding and sibling-block movement in the editor.
//
// A block is one of:
// - a heading section: the heading line plus everything up to (not
//   including) the next heading of the same or higher level
// - a list item: the item line plus following lines indented deeper
//   than it (children and continuation lines; blank lines count only
//   when a deeper line follows them)
// - any other line: just itself
//
// Ranges are [startLine, endLine) with 0-based line indexes.

import { headingLevel } from './editorTokens';

export interface BlockRange {
  start: number;
  end: number; // exclusive
}

const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s/;

export function listIndent(line: string): number | null {
  const m = line.match(LIST_ITEM);
  return m ? m[1].length : null;
}

export function blockRange(lines: string[], index: number): BlockRange {
  const line = lines[index] ?? '';
  const level = headingLevel(line);
  if (level > 0) {
    let end = index + 1;
    while (end < lines.length) {
      const l = headingLevel(lines[end]);
      if (l > 0 && l <= level) break;
      end++;
    }
    return { start: index, end };
  }
  const indent = listIndent(line);
  if (indent !== null) {
    let end = index + 1;
    let lastContent = index + 1;
    while (end < lines.length) {
      const l = lines[end];
      if (l.trim() === '') {
        end++;
        continue;
      }
      const li = listIndent(l);
      const lineIndent = li !== null ? li : l.match(/^\s*/)![0].length;
      if (lineIndent > indent) {
        end++;
        lastContent = end;
        continue;
      }
      break;
    }
    return { start: index, end: lastContent };
  }
  return { start: index, end: index + 1 };
}

/** The block that contains `index`: a heading/list ancestor if any. */
export function containingBlock(lines: string[], index: number): BlockRange {
  // Walk up: if this line is inside a list item's children or a heading
  // section, the movable/foldable unit is that ancestor. Only the
  // nearest list ancestor counts; a list item line itself is its own
  // block, and a plain line is its own block even inside a section.
  if (headingLevel(lines[index] ?? '') > 0 || listIndent(lines[index] ?? '') !== null) {
    return blockRange(lines, index);
  }
  const indent = (lines[index] ?? '').match(/^\s*/)![0].length;
  for (let i = index - 1; i >= 0; i--) {
    const li = listIndent(lines[i]);
    if (li !== null && li < indent) {
      const r = blockRange(lines, i);
      if (index < r.end) return r;
    }
  }
  return { start: index, end: index + 1 };
}

export interface SwapResult {
  lines: string[];
  /** New start line of the moved block. */
  movedStart: number;
}

/**
 * Swap the block containing `index` with its previous/next sibling
 * block. Returns null when there is no sibling in that direction.
 * Blank lines between the two blocks stay between them.
 */
export function swapBlock(
  lines: string[],
  index: number,
  direction: -1 | 1,
): SwapResult | null {
  const block = containingBlock(lines, index);
  const head = lines[block.start];
  const level = headingLevel(head);
  const indent = listIndent(head);

  let sibling: BlockRange | null = null;
  if (direction === -1) {
    for (let i = block.start - 1; i >= 0; i--) {
      const l = lines[i];
      if (l.trim() === '') continue;
      if (level > 0) {
        const ll = headingLevel(l);
        if (ll > 0 && ll < level) break;
        if (ll === level) {
          sibling = blockRange(lines, i);
          break;
        }
        continue;
      }
      if (indent !== null) {
        const li = listIndent(l);
        if (li !== null && li === indent) {
          sibling = blockRange(lines, i);
          break;
        }
        if (li !== null && li < indent) break;
        if (li === null && l.match(/^\s*/)![0].length <= indent) break;
        continue;
      }
      sibling = blockRange(lines, i);
      break;
    }
  } else {
    let i = block.end;
    while (i < lines.length && lines[i].trim() === '') i++;
    if (i < lines.length) {
      const l = lines[i];
      if (level > 0) {
        if (headingLevel(l) === level) sibling = blockRange(lines, i);
      } else if (indent !== null) {
        if (listIndent(l) === indent) sibling = blockRange(lines, i);
      } else {
        sibling = blockRange(lines, i);
      }
    }
  }
  if (!sibling) return null;

  const first = direction === -1 ? sibling : block;
  const second = direction === -1 ? block : sibling;
  const between = lines.slice(first.end, second.start);
  const out = [
    ...lines.slice(0, first.start),
    ...lines.slice(second.start, second.end),
    ...between,
    ...lines.slice(first.start, first.end),
    ...lines.slice(second.end),
  ];
  const movedStart =
    direction === -1
      ? sibling.start
      : block.start + (sibling.end - sibling.start) + between.length;
  return { lines: out, movedStart };
}

/** Move a block past a single adjacent line (fallback when no sibling). */
export function moveBlockOneLine(
  lines: string[],
  index: number,
  direction: -1 | 1,
): SwapResult | null {
  const block = containingBlock(lines, index);
  if (direction === -1) {
    if (block.start === 0) return null;
    const out = [
      ...lines.slice(0, block.start - 1),
      ...lines.slice(block.start, block.end),
      lines[block.start - 1],
      ...lines.slice(block.end),
    ];
    return { lines: out, movedStart: block.start - 1 };
  }
  if (block.end >= lines.length) return null;
  const out = [
    ...lines.slice(0, block.start),
    lines[block.end],
    ...lines.slice(block.start, block.end),
    ...lines.slice(block.end + 1),
  ];
  return { lines: out, movedStart: block.start + 1 };
}

/** Nearest ancestor block (parent list item or heading section). */
export function parentBlock(lines: string[], index: number): BlockRange | null {
  const line = lines[index] ?? '';
  const level = headingLevel(line);
  const indent = listIndent(line);
  for (let i = index - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.trim() === '') continue;
    const ll = headingLevel(l);
    if (ll > 0) {
      if (level === 0 || ll < level) {
        const r = blockRange(lines, i);
        if (index < r.end) return r;
      }
      if (level > 0 && ll <= level) return null;
      continue;
    }
    const li = listIndent(l);
    if (li !== null) {
      const myIndent = indent !== null ? indent : line.match(/^\s*/)![0].length;
      if (li < myIndent) {
        const r = blockRange(lines, i);
        if (index < r.end) return r;
      }
    }
  }
  return null;
}
