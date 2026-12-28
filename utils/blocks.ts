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

// --- Drag-and-drop list block move ---

const NUMBERED_ITEM = /^(\s*)(\d+)([.)])(\s.*)?$/;

interface NumberedGroup {
  /** Line indexes of the numbered items at the group's indent. */
  items: number[];
  indent: number;
  /** Number written on the group's first item. */
  firstNumber: number;
}

/**
 * The numbered-list group at `indent` touching `anchor` (an item index,
 * or a gap between anchor-1 and anchor). Items of the group may be
 * separated by deeper-indented lines (children/continuations); a blank
 * line or anything else at or above the group indent ends the group, so
 * blank-separated lists and child groups under different parents never
 * merge.
 */
function numberedGroupAt(
  lines: string[],
  indent: number,
  anchor: number,
): NumberedGroup | null {
  const isItem = (i: number) => {
    const m = lines[i]?.match(NUMBERED_ITEM);
    return m !== null && m !== undefined && m[1].length === indent;
  };
  // Find a seed item at or adjacent to the anchor, scanning outward
  // over deeper/blank lines only.
  let seed = -1;
  for (const dir of [1, -1] as const) {
    let i = dir === 1 ? anchor : anchor - 1;
    while (i >= 0 && i < lines.length) {
      const l = lines[i];
      if (l.trim() === '') break;
      if (isItem(i)) { seed = i; break; }
      const li = l.match(/^\s*/)![0].length;
      if (li > indent) { i += dir; continue; }
      break;
    }
    if (seed !== -1) break;
  }
  if (seed === -1) return null;

  const items = [seed];
  for (const dir of [1, -1] as const) {
    let i = seed + dir;
    while (i >= 0 && i < lines.length) {
      const l = lines[i];
      if (l.trim() === '') break;
      if (isItem(i)) { items.push(i); i += dir; continue; }
      const li = l.match(/^\s*/)![0].length;
      if (li > indent) { i += dir; continue; }
      break;
    }
  }
  items.sort((a, b) => a - b);
  const firstNumber = parseInt(lines[items[0]].match(NUMBERED_ITEM)![2], 10);
  return { items, indent, firstNumber };
}

function renumberGroup(lines: string[], group: NumberedGroup, start: number): void {
  group.items.forEach((lineIndex, k) => {
    const m = lines[lineIndex].match(NUMBERED_ITEM)!;
    lines[lineIndex] = `${m[1]}${start + k}${m[3]}${m[4] ?? ''}`;
  });
}

/**
 * Move the list block starting at `startIndex` (item plus its children)
 * to before `insertIndex` in the original line array (0..lines.length;
 * dropping outside any list is fine), reindenting the whole block so
 * the head item sits at `newIndent` spaces. Returns null when the start
 * line is not a list item or the drop point is inside the block itself
 * (its own subtree); dropping at either boundary reindents in place.
 *
 * Numbered lists: only the groups the move actually touched are
 * renumbered — the source group the item left (or the two groups a
 * removed bullet was separating) and the destination group it joined.
 * Each keeps its original first number as the starting offset, so
 * intentional offsets survive; unrelated groups elsewhere, and nested
 * numbered children inside the moved block, are left untouched.
 */
export function moveListBlock(
  lines: string[],
  startIndex: number,
  insertIndex: number,
  newIndent: number,
): SwapResult | null {
  const oldIndent = listIndent(lines[startIndex] ?? '');
  if (oldIndent === null) return null;
  const block = blockRange(lines, startIndex);
  insertIndex = Math.max(0, Math.min(insertIndex, lines.length));
  if (insertIndex > block.start && insertIndex < block.end) return null;
  const targetIndent = Math.max(0, newIndent);

  const headNumbered = NUMBERED_ITEM.test(lines[startIndex]);
  const sourceGroupBefore = headNumbered
    ? numberedGroupAt(lines, oldIndent, startIndex)
    : null;

  const rest = [...lines.slice(0, block.start), ...lines.slice(block.end)];
  const insertAt =
    insertIndex > block.start
      ? insertIndex - (block.end - block.start)
      : insertIndex;

  // Destination group as it stands before insertion (in `rest`), and
  // the source-side group left behind at the removal point.
  const destGroupBefore = headNumbered
    ? numberedGroupAt(rest, targetIndent, insertAt)
    : null;
  const sourceGroupAfter = numberedGroupAt(rest, oldIndent, block.start);

  const delta = targetIndent - oldIndent;
  const movedBlock = lines.slice(block.start, block.end).map((l) => {
    if (l.trim() === '' || delta === 0) return l;
    if (delta > 0) return ' '.repeat(delta) + l;
    const remove = Math.min(-delta, l.match(/^\s*/)![0].length);
    return l.slice(remove);
  });

  const out = [
    ...rest.slice(0, insertAt),
    ...movedBlock,
    ...rest.slice(insertAt),
  ];
  const movedStart = insertAt;
  // Where the removal gap ended up in the result.
  const sourceGap =
    insertAt <= block.start ? block.start + movedBlock.length : block.start;

  const renumbered = new Set<number>();
  const renumberAt = (indent: number, anchor: number, start: number) => {
    const group = numberedGroupAt(out, indent, anchor);
    if (!group || group.items.some((i) => renumbered.has(i))) return;
    renumberGroup(out, group, start);
    group.items.forEach((i) => renumbered.add(i));
  };

  if (headNumbered) {
    // Destination group keeps its pre-insertion offset; a lone numbered
    // item dropped outside any group keeps its own number.
    const ownNumber = parseInt(lines[startIndex].match(NUMBERED_ITEM)![2], 10);
    // Moving within the same group: the offset is the group's original
    // first number, not whatever the removal left at the head.
    const sameGroup =
      destGroupBefore !== null &&
      sourceGroupAfter !== null &&
      destGroupBefore.items.some((i) => sourceGroupAfter.items.includes(i));
    const start = sameGroup
      ? sourceGroupBefore!.firstNumber
      : destGroupBefore?.firstNumber ?? ownNumber;
    renumberAt(targetIndent, movedStart, start);
  }
  if (sourceGroupAfter) {
    // Source group keeps the offset it had before the item left (so
    // removing the first item shifts the rest down to fill in). When a
    // bullet was removed from between two numbered groups, the merged
    // group keeps the earlier group's offset.
    const start = sourceGroupBefore?.firstNumber ?? sourceGroupAfter.firstNumber;
    renumberAt(oldIndent, sourceGap, start);
  }

  return { lines: out, movedStart };
}
