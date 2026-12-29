import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { EditorSelection, EditorState, Prec, StateEffect, StateField, Transaction } from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  EditorView,
  keymap,
  placeholder,
  ViewPlugin,
  ViewUpdate,
  WidgetType,
  drawSelection,
  highlightActiveLine,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyField,
  historyKeymap,
  indentLess,
  indentMore,
  moveLineDown,
  moveLineUp,
} from '@codemirror/commands';
import {
  codeFolding,
  foldEffect,
  foldedRanges,
  foldGutter,
  foldKeymap,
  foldService,
  indentUnit,
  toggleFold,
  unfoldEffect,
} from '@codemirror/language';
import { blockRange, containingBlock, listIndent, moveBlockOneLine, moveListBlock, parentBlock, swapBlock } from '../utils/blocks';
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  openSearchPanel,
  search,
  searchPanelOpen,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search';
import { Note } from '../types';
import WikiLinkPopup from './WikiLinkPopup';
import { cycleListMarker, headingLevel, toggleTaskCheckbox, cycleLinesMarker, mergeLines, imageOnlyLine, imageRowLine, isCodeFence, tokenizeLine } from '../utils/editorTokens';
import { linkAtCursor } from '../utils/linkAtCursor';
import { youtubeIdFromLine } from '../utils/youtube';
import {
  getEditorSession,
  registerEditorMount,
  saveEditorSessionState,
  unregisterEditorMount,
} from '../utils/editorSession';


// --- Folding + block movement ---
// Fold ranges come from utils/blocks (heading sections and list items
// with children). Folded state is kept per note in localStorage as
// anchor line texts (with occurrence index for duplicates), so it
// survives reloads; anchors that no longer match are ignored.
let foldLinesCache: { doc: unknown; lines: string[] } | null = null;
const docLines = (state: EditorState): string[] => {
  if (foldLinesCache?.doc !== state.doc) {
    foldLinesCache = { doc: state.doc, lines: state.doc.toString().split('\n') };
  }
  return foldLinesCache.lines;
};

const foldRangeForLine = (state: EditorState, lineIndex: number) => {
  const r = blockRange(docLines(state), lineIndex);
  if (r.end <= r.start + 1) return null;
  return {
    from: state.doc.line(r.start + 1).to,
    to: state.doc.line(r.end).to,
  };
};

interface FoldAnchor { text: string; occurrence: number }
const FOLDS_KEY = 'rhizonote_folds';
const loadFoldAnchors = (noteId: string): FoldAnchor[] => {
  try {
    const all = JSON.parse(localStorage.getItem(FOLDS_KEY) || '{}');
    return Array.isArray(all[noteId]) ? all[noteId] : [];
  } catch { return []; }
};
const saveFoldAnchors = (noteId: string, anchors: FoldAnchor[]) => {
  try {
    const all = JSON.parse(localStorage.getItem(FOLDS_KEY) || '{}');
    if (anchors.length) all[noteId] = anchors; else delete all[noteId];
    localStorage.setItem(FOLDS_KEY, JSON.stringify(all));
  } catch { /* storage unavailable */ }
};
const currentFoldAnchors = (state: EditorState): FoldAnchor[] => {
  const lines = docLines(state);
  const anchors: FoldAnchor[] = [];
  foldedRanges(state).between(0, state.doc.length, (from) => {
    const lineIndex = state.doc.lineAt(from).number - 1;
    const text = lines[lineIndex];
    const occurrence = lines.slice(0, lineIndex).filter((l) => l === text).length;
    anchors.push({ text, occurrence });
  });
  return anchors;
};

/** Alt+Up/Down: swap the current block with its sibling block. */
const moveBlock = (direction: -1 | 1) => (view: EditorView): boolean => {
  const { state } = view;
  const lines = docLines(state);
  const head = state.selection.main.head;
  const lineIndex = state.doc.lineAt(head).number - 1;
  const block = containingBlock(lines, lineIndex);
  const result = swapBlock(lines, lineIndex, direction) ?? moveBlockOneLine(lines, lineIndex, direction);
  if (!result) return true;
  const firstLine = Math.min(block.start, result.movedStart);
  const lastLine = Math.max(block.end, result.movedStart + (block.end - block.start));
  const from = state.doc.line(firstLine + 1).from;
  const to = lastLine < lines.length ? state.doc.line(lastLine + 1).from : state.doc.length;
  const insert = result.lines.slice(firstLine, lastLine).join('\n') + (lastLine < lines.length ? '\n' : '');
  const blockFrom = state.doc.line(block.start + 1).from;
  const movedFrom = result.lines.slice(0, result.movedStart).join('\n').length + (result.movedStart ? 1 : 0);
  const newHead = movedFrom + (head - blockFrom);
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: newHead },
    scrollIntoView: true,
    userEvent: 'move',
  });
  return true;
};

/** Ctrl+Left: fold the parent block and move the cursor to its start. */
const foldParent = (view: EditorView): boolean => {
  const { state } = view;
  const lines = docLines(state);
  const lineIndex = state.doc.lineAt(state.selection.main.head).number - 1;
  const parent = parentBlock(lines, lineIndex);
  if (!parent) return false;
  const range = foldRangeForLine(state, parent.start);
  const cursor = state.doc.line(parent.start + 1).from;
  view.dispatch({
    ...(range ? { effects: foldEffect.of(range) } : {}),
    selection: { anchor: cursor },
    scrollIntoView: true,
    userEvent: 'select',
  });
  return true;
};

/** Ctrl+Right: unfold the folded block at the cursor line. */
const unfoldAtCursor = (view: EditorView): boolean => {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  let range: { from: number; to: number } | null = null;
  foldedRanges(state).between(line.from, line.to, (from, to) => {
    if (!range) range = { from, to };
  });
  if (!range) return false;
  view.dispatch({ effects: unfoldEffect.of(range) });
  return true;
};

export interface SelectionMenuInfo {
  text: string;
  start: number;
  end: number;
  /** Viewport coordinates of the selection start (top-center). */
  clientTop: number;
  clientLeft: number;
}

export interface CodeMirrorEditorHandle {
  focus: (position?: 'start' | 'end') => void;
  openSearch: (replace?: boolean) => void;
  getSelection: () => { anchor: number; head: number } | null;
  insertText: (text: string) => void;
  replaceRange: (start: number, end: number, text: string, cursor?: number) => void;
  jumpToLine: (lineIndex: number) => void;
}

interface CodeMirrorEditorProps {
  value: string;
  onChange: (value: string, cursor: number) => void;
  onBlur: () => void;
  onLinkClick: (title: string) => void;
  /** Create a note from selected text; return its title, or null to abort. */
  onExtractNote?: (text: string) => string | null;
  onSelectionMenu: (info: SelectionMenuInfo | null) => void;
  onSelectionChange?: (anchor: number, head: number) => void;
  onSearchOpen?: () => void;
  initialSelection?: { anchor: number; head: number } | null;
  /** Restore the saved cursor/selection for this note (session-only).
   *  False when opening via search/task/link jump, whose target wins.
   *  Undo history is restored either way when the content matches. */
  restoreSelection?: boolean;
  autoFocus?: boolean;
  existingTitles: Set<string>;
  currentNoteId?: string;
  linkCandidates: Note[];
  fontSize: number;
  searchQuery: string;
  highlightedLine?: { lineIndex: number } | null;
  focusSignal?: { seq: number; position: 'start' | 'end' } | null;
  isActive: boolean;
  zen?: boolean;
}

const forceDecorations = StateEffect.define<null>();
const setFlashLine = StateEffect.define<number | null>();
// Whether the user is actually editing (focused, and keyboard open on
// mobile). When false, the cursor line renders in preview form too:
// checkboxes/images as widgets instead of Markdown source.
const setEditingActive = StateEffect.define<boolean>();
const editingActiveField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setEditingActive)) return effect.value;
    }
    return value;
  },
});

const flashLineField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setFlashLine)) return effect.value;
    }
    return value;
  },
});

// Line range [start, end) currently being drag-moved by its list marker.
const setDragBlock = StateEffect.define<{ start: number; end: number } | null>();
const dragBlockField = StateField.define<{ start: number; end: number } | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setDragBlock)) return effect.value;
    }
    return value;
  },
});

class ImageWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly alt: string,
    readonly block: boolean,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.url === this.url && other.alt === this.alt && other.block === this.block;
  }
  get estimatedHeight() {
    return this.block ? 240 : -1;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span');
    wrap.className = this.block ? 'cm-image-widget cm-image-block' : 'cm-image-widget';
    const img = document.createElement('img');
    img.src = this.url;
    img.alt = this.alt;
    img.title = this.alt;
    img.loading = 'lazy';
    img.onload = () => view.requestMeasure();
    img.onerror = () => {
      wrap.classList.add('cm-image-error');
      wrap.textContent = this.alt ? `🖼 ${this.alt}` : '🖼 (image failed to load)';
      view.requestMeasure();
    };
    wrap.appendChild(img);
    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(wrap);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: false });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}

class ImageRowWidget extends WidgetType {
  constructor(readonly items: { url: string; alt: string; href?: string }[]) {
    super();
  }
  eq(other: ImageRowWidget) {
    return JSON.stringify(other.items) === JSON.stringify(this.items);
  }
  get estimatedHeight() {
    return 240;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-image-row';
    for (const item of this.items) {
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = item.alt;
      img.title = item.alt;
      img.loading = 'lazy';
      img.onload = () => view.requestMeasure();
      img.onerror = () => view.requestMeasure();
      if (item.href) {
        const a = document.createElement('a');
        a.href = item.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.appendChild(img);
        wrap.appendChild(a);
      } else {
        wrap.appendChild(img);
      }
    }
    wrap.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('a')) return;
      e.preventDefault();
      const pos = view.posAtDOM(wrap);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: false });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}

class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: TaskWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.checked;
    box.className = 'cm-task-checkbox';
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(box);
      // pos points at the "[" of "[ ]" / "[x]"; toggle the middle character.
      const current = view.state.doc.sliceString(pos + 1, pos + 2);
      view.dispatch({
        changes: { from: pos + 1, to: pos + 2, insert: current.toLowerCase() === 'x' ? ' ' : 'x' },
      });
    });
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

class YoutubeWidget extends WidgetType {
  constructor(readonly videoId: string) { super(); }
  eq(other: YoutubeWidget) { return other.videoId === this.videoId; }
  get estimatedHeight() { return 320; }
  toDOM() {
    const wrap = document.createElement('div');
    wrap.className = 'cm-youtube-widget';
    wrap.style.cssText = 'display:inline-block;vertical-align:top;position:relative;aspect-ratio:16/9;width:min(640px,100%);margin:0;line-height:0;font-size:0';
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${this.videoId}`;
    iframe.title = 'YouTube';
    iframe.loading = 'lazy';
    iframe.allowFullscreen = true;
    iframe.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:8px';
    wrap.appendChild(iframe);
    return wrap;
  }
  ignoreEvent() { return true; }
}

interface DecorationContext {
  existingTitles: Set<string>;
  searchQuery: string;
}

function buildDecorations(view: EditorView, ctx: DecorationContext): DecorationSet {
  const ranges: { from: number; to: number; value: Decoration }[] = [];
  const builder = {
    add(from: number, to: number, value: Decoration) {
      ranges.push({ from, to, value });
    },
  };
  const { state } = view;
  const selection = state.selection.main;
  const flashLine = state.field(flashLineField, false);
  const dragBlock = state.field(dragBlockField, false);
  const editingActive = state.field(editingActiveField, false) ?? false;

  // Fence state must be known at the first visible line, so scan from the top.
  let inCodeBlock = false;
  const firstVisible = view.visibleRanges.length
    ? state.doc.lineAt(view.visibleRanges[0].from).number
    : 1;
  for (let n = 1; n < firstVisible; n++) {
    if (isCodeFence(state.doc.line(n).text)) inCodeBlock = !inCodeBlock;
  }

  const add = (from: number, to: number, deco: Decoration) => {
    if (to > from) builder.add(from, to, deco);
  };

  for (const range of view.visibleRanges) {
    let pos = range.from;
    while (pos <= range.to) {
      const line = state.doc.lineAt(pos);
      const text = line.text;
      const cursorOnLine = editingActive && selection.from <= line.to && selection.to >= line.from;

      if (flashLine !== null && flashLine !== undefined && line.number - 1 === flashLine) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-flash-line' }));
      }
      if (dragBlock && line.number - 1 >= dragBlock.start && line.number - 1 < dragBlock.end) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-dragging-line' }));
      }
      // List marker = drag handle. Task lines hide the marker behind the
      // checkbox widget off the cursor line; the checkbox is the handle
      // there. Horizontal rules are not list items.
      const markerMatch = text.match(/^(\s*)([-*+]|\d+[.)])(\s)/);
      if (markerMatch && !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(text)) {
        const markerFrom = line.from + markerMatch[1].length;
        builder.add(
          markerFrom,
          markerFrom + markerMatch[2].length,
          Decoration.mark({
            class: 'cm-list-marker',
            attributes: { 'data-list-line': String(line.number - 1) },
          }),
        );
      }

      if (isCodeFence(text)) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-codeblock-line' }));
        inCodeBlock = !inCodeBlock;
        pos = line.to + 1;
        continue;
      }
      if (inCodeBlock) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-codeblock-line' }));
        pos = line.to + 1;
        continue;
      }

      const ytId = youtubeIdFromLine(text);
      if (ytId && !cursorOnLine) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-image-line' }));
        builder.add(line.from, line.to, Decoration.replace({ widget: new YoutubeWidget(ytId) }));
        pos = line.to + 1;
        continue;
      }

      const imageRow = cursorOnLine ? null : imageRowLine(text);
      if (imageRow) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-image-line' }));
        builder.add(line.from, line.to, Decoration.replace({ widget: new ImageRowWidget(imageRow) }));
        pos = line.to + 1;
        continue;
      }

      const level = headingLevel(text);
      if (level > 0) {
        builder.add(line.from, line.from, Decoration.line({ class: `cm-heading cm-heading-${level}` }));
        builder.add(
          line.from,
          line.from + level,
          Decoration.mark({ class: 'cm-heading-marker' }),
        );
      }
      if (/^\s*>/.test(text)) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-quote-line' }));
      }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(text)) {
        builder.add(line.from, line.from, Decoration.line({ class: 'cm-hr-line' }));
      }

      const imageOnly = imageOnlyLine(text);
      for (const token of tokenizeLine(text)) {
        const from = line.from + token.from;
        const to = line.from + token.to;
        switch (token.type) {
          case 'image':
            if (!cursorOnLine && token.url) {
              if (imageOnly !== null) {
                // Zero the line's line-height (see .cm-image-line):
                // otherwise the line strut remains as a one-line gap
                // around the image. A block widget also works in
                // theory but broke cursor movement in practice.
                builder.add(line.from, line.from, Decoration.line({ class: 'cm-image-line' }));
              }
              builder.add(
                from,
                to,
                Decoration.replace({
                  widget: new ImageWidget(token.url, token.alt || '', imageOnly !== null),
                }),
              );
            } else {
              add(from, to, Decoration.mark({ class: 'cm-image-source' }));
            }
            break;
          case 'wiki': {
            // On the cursor line links are plain text: no color, underline,
            // or click target while editing the line. Off the line they
            // render as links again (ghost links regain their red tint).
            if (cursorOnLine) break;
            const exists = token.title !== undefined && ctx.existingTitles.has(token.title);
            add(
              from,
              to,
              Decoration.mark({
                class: exists ? 'cm-wiki-link' : 'cm-wiki-link cm-wiki-ghost',
                attributes: { 'data-link-title': token.title || '' },
              }),
            );
            break;
          }
          case 'link': {
            if (cursorOnLine) break;
            // Off the cursor line a Markdown link previews as its text
            // only: hide the brackets and the URL, keep the text as the
            // click target. The cursor line shows the full source plain.
            const textFrom = from + 1;
            const textTo = textFrom + (token.title?.length ?? 0);
            builder.add(from, textFrom, Decoration.replace({}));
            add(
              textFrom,
              textTo,
              Decoration.mark({
                class: 'cm-md-link',
                attributes: { 'data-url': token.url || '' },
              }),
            );
            builder.add(textTo, to, Decoration.replace({}));
            break;
          }
          case 'url':
            if (cursorOnLine) break;
            add(
              from,
              to,
              Decoration.mark({
                class: 'cm-md-link',
                attributes: { 'data-url': token.url || '' },
              }),
            );
            break;
          case 'task':
            if (!cursorOnLine) {
              // Preview state: hide the list marker ("- ") and show only
              // the checkbox. On the cursor line the source stays as-is.
              const indentLength = text.match(/^\s*/)?.[0].length ?? 0;
              if (from > line.from + indentLength) {
                builder.add(
                  line.from + indentLength,
                  from,
                  Decoration.replace({}),
                );
              }
              builder.add(
                from,
                to,
                Decoration.replace({ widget: new TaskWidget(!!token.checked) }),
              );
              if (token.checked) {
                builder.add(line.from, line.from, Decoration.line({ class: 'cm-task-done' }));
              }
            }
            break;
          case 'code':
            add(from, to, Decoration.mark({ class: 'cm-inline-code' }));
            break;
          case 'bold':
            add(from, to, Decoration.mark({ class: 'cm-bold' }));
            break;
          case 'italic':
            add(from, to, Decoration.mark({ class: 'cm-italic' }));
            break;
          case 'strike':
            add(from, to, Decoration.mark({ class: 'cm-strike' }));
            break;
        }
      }
      pos = line.to + 1;
    }
  }

  if (ctx.searchQuery) {
    const docText = state.doc.toString().toLowerCase();
    const query = ctx.searchQuery.toLowerCase();
    let index = docText.indexOf(query);
    while (index !== -1) {
      builder.add(index, index + query.length, Decoration.mark({ class: 'cm-search-match' }));
      index = docText.indexOf(query, index + query.length);
    }
  }

  return Decoration.set(ranges, true);
}

// Previewed constructs hide part of their source, so a visual column
// maps to a source position inside the hidden syntax: a Markdown link's
// text start is right after "[", and a task line's left edge is right
// before "[ ]" (the "- " marker is hidden). Landing there on vertical
// movement feels off once the source expands, so snap the landing to
// the outside of the construct: before "[" / the list marker at the
// start, after ")" / the checkbox at the end. Lines the selection
// already overlaps are expanded, not previewed, and code-block lines
// never preview; both are left alone.
function snapPreviewLanding(view: EditorView, pos: number): number {
  const { state } = view;
  const line = state.doc.lineAt(pos);
  const selection = state.selection.main;
  if (selection.from <= line.to && selection.to >= line.from) return pos;
  if (isCodeFence(line.text)) return pos;
  let inCodeBlock = false;
  for (let n = 1; n < line.number; n++) {
    if (isCodeFence(state.doc.line(n).text)) inCodeBlock = !inCodeBlock;
  }
  if (inCodeBlock) return pos;
  for (const token of tokenizeLine(line.text)) {
    if (token.type === 'task') {
      const indentLength = line.text.match(/^\s*/)?.[0].length ?? 0;
      const markerFrom = line.from + indentLength;
      const checkboxTo = line.from + token.to;
      if (pos >= markerFrom && pos < checkboxTo) return markerFrom;
      if (pos === checkboxTo) {
        return line.text[token.to] === ' ' ? checkboxTo + 1 : checkboxTo;
      }
      continue;
    }
    if (token.type !== 'link') continue;
    const from = line.from + token.from;
    const to = line.from + token.to;
    const textFrom = from + 1;
    const textTo = textFrom + (token.title?.length ?? 0);
    if (pos >= from && pos <= textFrom) return from;
    if (pos >= textTo && pos <= to) return to;
  }
  return pos;
}

function moveVertical(forward: boolean, extend: boolean) {
  return (view: EditorView): boolean => {
    const range = view.state.selection.main;
    let selection;
    if (extend) {
      const moved = view.moveVertically(range, forward);
      const head = snapPreviewLanding(view, moved.head);
      selection = EditorSelection.range(range.anchor, head, moved.goalColumn, undefined, moved.assoc);
    } else if (!range.empty) {
      selection = EditorSelection.cursor(forward ? range.to : range.from);
    } else {
      const moved = view.moveVertically(range, forward);
      if (moved.head === range.head) {
        selection = view.moveToLineBoundary(range, forward);
      } else {
        const head = snapPreviewLanding(view, moved.head);
        selection = EditorSelection.cursor(head, moved.assoc, undefined, moved.goalColumn);
      }
    }
    if (selection.eq(view.state.selection.main, true)) return false;
    view.dispatch({ selection, scrollIntoView: true, userEvent: 'select' });
    return true;
  };
}

// Clicking in the empty space right of a line's displayed end should put
// the cursor at the source line end. Without this, previewed constructs
// (a Markdown link's hidden "](url)", an image's source) map that click
// to a position inside the hidden syntax. Only the line's last visual
// row counts, so clicking right of a wrapped row keeps default mapping.
function lineEndClickPos(view: EditorView, event: MouseEvent): number | null {
  if (event.button !== 0) return null;
  const target = event.target as HTMLElement;
  if (target.closest('.cm-panels, [data-link-title], [data-url], input, button')) return null;
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return null;
  const line = view.state.doc.lineAt(pos);
  const endCoords = view.coordsAtPos(line.to);
  if (!endCoords) return null;
  if (event.clientY < endCoords.top || event.clientY > endCoords.bottom) return null;
  if (event.clientX <= endCoords.right) return null;
  return line.to;
}

const lineEndMouseSelection = EditorView.mouseSelectionStyle.of((view, event) => {
  const startPos = lineEndClickPos(view, event);
  if (startPos === null) return null;
  const startSelection = view.state.selection.main;
  return {
    get(curEvent: MouseEvent, extend: boolean) {
      if (curEvent === event) {
        return extend
          ? EditorSelection.single(startSelection.anchor, startPos)
          : EditorSelection.single(startPos, startPos);
      }
      const endPos = view.posAtCoords({ x: curEvent.clientX, y: curEvent.clientY });
      if (endPos === null) return EditorSelection.single(startPos, startPos);
      return EditorSelection.single(startPos, endPos);
    },
    update() { return false; },
  };
});


// --- List drag-and-drop by the marker ---
// Grab a list item by its marker (or its checkbox widget) and drag it
// to a new position/depth; children move with it (blockRange). The doc
// is not mutated during the drag — an insertion indicator shows the
// target, and the drop is a single transaction via moveListBlock.
// Mouse/pen: drag starts after a small movement threshold; a click
// without moving places the cursor at the content start (marker) or
// toggles the task (checkbox). Touch: long-press (400ms, the outline
// precedent) grabs; a tap keeps the click behavior. Horizontal depth
// is relative to the grab point at 36px per level, like the outline.
const LIST_DRAG_PX_PER_LEVEL = 36;
const LIST_DRAG_LONG_PRESS_MS = 400;

interface ListDragState {
  pointerId: number;
  pointerType: string;
  isCheckbox: boolean;
  startLine: number;
  block: { start: number; end: number };
  oldIndent: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  baseLeft: number;
  active: boolean;
  insertIndex: number;
  newIndent: number;
  timer: number | null;
  scrollTimer: number | null;
}

function setupListDrag(view: EditorView): () => void {
  let drag: ListDragState | null = null;
  let suppressClick = false;
  const indicator = document.createElement('div');
  indicator.className = 'cm-drop-indicator';
  indicator.style.display = 'none';
  document.body.appendChild(indicator);

  const contentStartOffset = (text: string) =>
    text.match(/^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s*)?/)?.[0].length ?? 0;


  // The marker glyph is a small target on touch, so also accept presses
  // in the zone from the line's left edge to just past the content start.
  const findHandle = (clientX: number, clientY: number, target: HTMLElement) => {
    const marker = target.closest('.cm-list-marker') as HTMLElement | null;
    const checkbox = target.closest('.cm-task-checkbox') as HTMLElement | null;
    if (marker || checkbox) {
      const lineIndex = marker
        ? Number(marker.dataset.listLine)
        : view.state.doc.lineAt(view.posAtDOM(checkbox!)).number - 1;
      return { lineIndex, isCheckbox: !!checkbox, el: (marker ?? checkbox)! };
    }
    const pos = view.posAtCoords({ x: clientX, y: clientY });
    if (pos === null) return null;
    const line = view.state.doc.lineAt(pos);
    if (listIndent(line.text) === null) return null;
    const contentPos = line.from + contentStartOffset(line.text);
    const coords = view.coordsAtPos(contentPos);
    if (!coords || clientX > coords.left + 12) return null;
    const isTask = /^\s*[-*+]\s+\[[ xX]\]/.test(line.text);
    return { lineIndex: line.number - 1, isCheckbox: isTask, el: null as HTMLElement | null };
  };

  const toggleCheckbox = (lineIndex: number) => {
    const line = view.state.doc.line(lineIndex + 1);
    const m = line.text.match(/\[[ xX]\]/);
    if (!m || m.index === undefined) return;
    const pos = line.from + m.index + 1;
    const current = view.state.doc.sliceString(pos, pos + 1);
    view.dispatch({
      changes: { from: pos, to: pos + 1, insert: current.toLowerCase() === 'x' ? ' ' : 'x' },
    });
  };

  const maxIndentFor = (insertIndex: number, lines: string[], block: { start: number; end: number }) => {
    for (let i = insertIndex - 1; i >= 0; i--) {
      if (i >= block.start && i < block.end) continue;
      const l = lines[i];
      if (l.trim() === '') continue;
      if (headingLevel(l) > 0) return 0;
      const li = listIndent(l);
      if (li !== null) return li + 2;
      return l.match(/^\s*/)![0].length;
    }
    return 0;
  };

  const computeTarget = (clientX: number, clientY: number) => {
    if (!drag) return;
    const lines = docLines(view.state);
    const contentRect = view.contentDOM.getBoundingClientRect();
    const x = Math.max(contentRect.left + 2, Math.min(clientX, contentRect.right - 2));
    const pos = view.posAtCoords({ x, y: clientY });
    let insertIndex: number;
    if (pos === null) {
      insertIndex = clientY < view.documentTop ? 0 : lines.length;
    } else {
      const line = view.state.doc.lineAt(pos);
      const row = view.coordsAtPos(pos);
      const after = row ? clientY > (row.top + row.bottom) / 2 : false;
      insertIndex = after ? line.number : line.number - 1;
    }
    // Don't drop inside someone else's folded subtree: snap past it.
    foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
      const headLine = view.state.doc.lineAt(from).number - 1;
      const lastLine = view.state.doc.lineAt(to).number - 1;
      const own = headLine >= drag!.block.start && headLine < drag!.block.end;
      if (!own && insertIndex > headLine && insertIndex <= lastLine) {
        insertIndex = lastLine + 1;
      }
    });
    // Never into the dragged block's own subtree.
    if (insertIndex > drag.block.start && insertIndex < drag.block.end) {
      const topBlock = view.lineBlockAt(view.state.doc.line(drag.block.start + 1).from);
      const bottomBlock = view.lineBlockAt(view.state.doc.line(drag.block.end).from);
      const midY = view.documentTop + (topBlock.top + bottomBlock.bottom) / 2;
      insertIndex = clientY < midY ? drag.block.start : drag.block.end;
    }
    const deltaLevels = Math.round((clientX - drag.startX) / LIST_DRAG_PX_PER_LEVEL);
    const maxIndent = maxIndentFor(insertIndex, lines, drag.block);
    drag.insertIndex = insertIndex;
    drag.newIndent = Math.max(0, Math.min(drag.oldIndent + deltaLevels * 2, maxIndent));

    const top =
      insertIndex < lines.length
        ? view.documentTop + view.lineBlockAt(view.state.doc.line(insertIndex + 1).from).top
        : view.documentTop + view.lineBlockAt(view.state.doc.line(lines.length).from).bottom;
    const left = drag.baseLeft + drag.newIndent * view.defaultCharacterWidth;
    indicator.style.display = 'block';
    indicator.style.top = `${top - 1}px`;
    indicator.style.left = `${left}px`;
    indicator.style.width = `${Math.max(24, contentRect.right - 8 - left)}px`;
  };

  const cleanup = () => {
    if (drag?.timer !== null && drag?.timer !== undefined) window.clearTimeout(drag.timer);
    if (drag?.scrollTimer !== null && drag?.scrollTimer !== undefined) window.clearInterval(drag.scrollTimer);
    if (drag?.active) {
      view.dispatch({ effects: setDragBlock.of(null) });
      view.dom.classList.remove('cm-list-dragging');
    }
    document.body.classList.remove('cm-list-dragging-body');
    indicator.style.display = 'none';
    drag = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('keydown', onKeyDown, true);
  };

  const activate = () => {
    if (!drag || drag.active) return;
    drag.active = true;
    drag.timer = null;
    window.getSelection()?.removeAllRanges();
    view.dom.classList.add('cm-list-dragging');
    document.body.classList.add('cm-list-dragging-body');
    view.dispatch({ effects: setDragBlock.of({ start: drag.block.start, end: drag.block.end }) });
    computeTarget(drag.lastX, drag.lastY);
    // Edge auto-scroll of the outer scroll container (outline precedent).
    drag.scrollTimer = window.setInterval(() => {
      if (!drag?.active) return;
      const scroller = view.dom.closest('.editor-scroll') as HTMLElement | null;
      if (!scroller) return;
      const rect = scroller.getBoundingClientRect();
      const edge = 48;
      const y = drag.lastY;
      if (y < rect.top + edge) scroller.scrollTop -= Math.max(2, (rect.top + edge - y) / 4);
      else if (y > rect.bottom - edge) scroller.scrollTop += Math.max(2, (y - (rect.bottom - edge)) / 4);
      else return;
      computeTarget(drag.lastX, drag.lastY);
    }, 16);
  };

  const drop = () => {
    if (!drag) return;
    const lines = docLines(view.state);
    const result = moveListBlock(lines, drag.startLine, drag.insertIndex, drag.newIndent);
    suppressClick = true;
    window.setTimeout(() => { suppressClick = false; }, 300);
    if (!result || result.lines.every((l, i) => l === lines[i])) return;
    // Replace only the differing span so folds/selection elsewhere map
    // through untouched; still a single transaction (one undo).
    let first = 0;
    while (first < lines.length && result.lines[first] === lines[first]) first++;
    let last = lines.length - 1;
    while (last > first && result.lines[last] === lines[last]) last--;
    const from = view.state.doc.line(first + 1).from;
    const to = last + 1 < lines.length ? view.state.doc.line(last + 2).from : view.state.doc.length;
    const insert =
      result.lines.slice(first, last + 1).join('\n') + (last + 1 < lines.length ? '\n' : '');
    const movedOffset =
      result.lines.slice(0, result.movedStart).join('\n').length +
      (result.movedStart ? 1 : 0) +
      contentStartOffset(result.lines[result.movedStart]);
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: movedOffset },
      effects: setDragBlock.of(null),
      scrollIntoView: true,
      userEvent: 'move',
    });
    // cleanup() would dispatch setDragBlock again; mark inactive first.
    drag.active = false;
    view.dom.classList.remove('cm-list-dragging');
    document.body.classList.remove('cm-list-dragging-body');
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    if (!drag.active) {
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (drag.pointerType === 'touch') {
        // Movement before the long-press fires cancels the grab.
        if (dist > 10) cleanup();
        return;
      }
      if (dist <= 4) return;
      activate();
    }
    e.preventDefault();
    computeTarget(e.clientX, e.clientY);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const wasActive = drag.active;
    const { isCheckbox, startLine } = drag;
    if (wasActive) {
      drop();
    } else if (isCheckbox) {
      toggleCheckbox(startLine);
      suppressClick = true;
      window.setTimeout(() => { suppressClick = false; }, 300);
    } else {
      const line = view.state.doc.line(startLine + 1);
      view.dispatch({ selection: { anchor: line.from + contentStartOffset(line.text) } });
      view.focus();
    }
    cleanup();
  };

  const onPointerCancel = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.pointerId) cleanup();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (drag?.active && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      suppressClick = true;
      window.setTimeout(() => { suppressClick = false; }, 300);
      cleanup();
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (drag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const handle = findHandle(e.clientX, e.clientY, e.target as HTMLElement);
    if (!handle) return;
    const lines = docLines(view.state);
    const lineIndex = handle.lineIndex;
    const oldIndent = listIndent(lines[lineIndex] ?? '');
    if (oldIndent === null) return;
    // Claim the gesture: no text selection, no scroll from the handle,
    // no compatibility click (tap behavior is handled on pointerup).
    e.preventDefault();
    e.stopPropagation();
    document.body.classList.add('cm-list-dragging-body');
    window.getSelection()?.removeAllRanges();
    const lineForRect = view.state.doc.line(lineIndex + 1);
    const rect = handle.el
      ? handle.el.getBoundingClientRect()
      : view.coordsAtPos(lineForRect.from + (listIndent(lineForRect.text) ?? 0)) ?? { left: e.clientX };
    drag = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      isCheckbox: handle.isCheckbox,
      startLine: lineIndex,
      block: blockRange(lines, lineIndex),
      oldIndent,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      baseLeft: rect.left - oldIndent * view.defaultCharacterWidth,
      active: false,
      insertIndex: lineIndex,
      newIndent: oldIndent,
      timer: null,
      scrollTimer: null,
    };
    if (e.pointerType === 'touch') {
      drag.timer = window.setTimeout(activate, LIST_DRAG_LONG_PRESS_MS);
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown, true);
  };

  const onClickCapture = (e: MouseEvent) => {
    if (suppressClick) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    if (t && findHandle(t.clientX, t.clientY, e.target as HTMLElement)) e.preventDefault();
  };
  const onSelectStart = (e: Event) => {
    if (drag) e.preventDefault();
  };
  const onContextMenu = (e: Event) => {
    const target = e.target as HTMLElement;
    if (drag || target.closest('.cm-list-marker, .cm-task-checkbox')) e.preventDefault();
  };
  view.dom.addEventListener('pointerdown', onPointerDown, true);
  view.dom.addEventListener('touchstart', onTouchStart, { capture: true, passive: false });
  view.dom.addEventListener('selectstart', onSelectStart, true);
  view.dom.addEventListener('contextmenu', onContextMenu, true);
  view.dom.addEventListener('click', onClickCapture, true);
  return () => {
    cleanup();
    view.dom.removeEventListener('pointerdown', onPointerDown, true);
    view.dom.removeEventListener('touchstart', onTouchStart, true);
    view.dom.removeEventListener('selectstart', onSelectStart, true);
    view.dom.removeEventListener('contextmenu', onContextMenu, true);
    view.dom.removeEventListener('click', onClickCapture, true);
    indicator.remove();
  };
}

const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, CodeMirrorEditorProps>(
  (props, ref) => {
    const rootRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const propsRef = useRef(props);
    propsRef.current = props;
    const lastEmittedRef = useRef(props.value);
    // Selection from before the search panel opened, restored when the
    // panel is toggled closed with Ctrl+F / the toolbar button.
    const searchReturnSelectionRef = useRef<{ anchor: number; head: number } | null>(null);

    const [popup, setPopup] = useState<{
      query: string;
      pos: { top?: number; bottom?: number; left: number };
      openFrom: number;
    } | null>(null);
    const popupRef = useRef(popup);
    popupRef.current = popup;

    const popupHasCandidates = () => {
      const current = popupRef.current;
      if (!current) return false;
      const query = current.query.toLowerCase();
      return propsRef.current.linkCandidates.some(
        (n) =>
          n.id !== propsRef.current.currentNoteId &&
          n.title.toLowerCase().includes(query),
      );
    };

    const checkAutocomplete = (view: EditorView) => {
      if (view.composing) return;
      const cursor = view.state.selection.main.head;
      const textBefore = view.state.doc.sliceString(0, cursor);
      const lastOpen = textBefore.lastIndexOf('[[');
      const lastClose = textBefore.lastIndexOf(']]');
      if (lastOpen !== -1 && lastOpen > lastClose) {
        const query = textBefore.slice(lastOpen + 2);
        if (!query.includes('\n') && !query.includes('`')) {
          const coords = view.coordsAtPos(cursor);
          if (coords) {
            const left = Math.max(8, Math.min(coords.left, window.innerWidth - 272));
            const top = coords.bottom + 4;
            const visibleBottom = window.visualViewport
              ? window.visualViewport.offsetTop + window.visualViewport.height
              : window.innerHeight;
            if (top + 240 > visibleBottom) {
              setPopup({
                query,
                openFrom: lastOpen,
                pos: { bottom: window.innerHeight - coords.top + 4, left },
              });
            } else {
              setPopup({ query, openFrom: lastOpen, pos: { top, left } });
            }
            return;
          }
        }
      }
      setPopup(null);
    };

    const reportSelectionMenu = (view: EditorView) => {
      const { from, to } = view.state.selection.main;
      if (from === to) {
        propsRef.current.onSelectionMenu(null);
        return;
      }
      const startCoords = view.coordsAtPos(from);
      const endCoords = view.coordsAtPos(to);
      if (!startCoords) return;
      // Center above the selected text; for multi-line selections use
      // the editor's horizontal center above the first line.
      const sameLine =
        endCoords && Math.abs(endCoords.top - startCoords.top) < 2;
      const clientLeft = sameLine
        ? (startCoords.left + endCoords.right) / 2
        : view.dom.getBoundingClientRect().left +
          view.dom.getBoundingClientRect().width / 2;
      propsRef.current.onSelectionMenu({
        text: view.state.doc.sliceString(from, to),
        start: from,
        end: to,
        clientTop: startCoords.top,
        clientLeft,
      });
    };

    const toggleNoteSearch = (view: EditorView, replace = false) => {
      if (searchPanelOpen(view.state)) {
        if (replace) {
          // Ctrl+H while open just moves focus to the replace field.
          const input = view.dom.querySelector<HTMLInputElement>('.cm-search input[name="replace"]');
          input?.focus();
          input?.select();
          return true;
        }
        closeSearchPanel(view);
        const saved = searchReturnSelectionRef.current;
        searchReturnSelectionRef.current = null;
        if (saved) {
          const clamp = (pos: number) => Math.max(0, Math.min(pos, view.state.doc.length));
          view.dispatch({
            selection: { anchor: clamp(saved.anchor), head: clamp(saved.head) },
            effects: EditorView.scrollIntoView(clamp(saved.head), { y: 'nearest' }),
          });
        }
        view.focus();
        return true;
      }
      const selection = view.state.selection.main;
      searchReturnSelectionRef.current = { anchor: selection.anchor, head: selection.head };
      const seed = propsRef.current.searchQuery;
      if (seed && selection.empty) {
        view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: seed })) });
      }
      openSearchPanel(view);
      propsRef.current.onSearchOpen?.();
      propsRef.current.onSelectionMenu(null);
      if (replace) {
        requestAnimationFrame(() => {
          const input = view.dom.querySelector<HTMLInputElement>('.cm-search input[name="replace"]');
          input?.focus();
          input?.select();
        });
      }
      return true;
    };

    const wrapSelection = (view: EditorView, prefix: string, suffix: string) => {
      const { from, to } = view.state.selection.main;
      if (from === to) return true;
      const text = view.state.doc.sliceString(from, to);
      view.dispatch({
        changes: { from, to, insert: prefix + text + suffix },
        selection: { anchor: from, head: to + prefix.length + suffix.length },
      });
      return true;
    };

    useEffect(() => {
      if (!rootRef.current) return;

      const decorationPlugin = ViewPlugin.fromClass(
        class {
          decorations: DecorationSet;
          constructor(view: EditorView) {
            this.decorations = buildDecorations(view, {
              existingTitles: propsRef.current.existingTitles,
              searchQuery: searchPanelOpen(view.state) ? '' : propsRef.current.searchQuery,
            });
          }
          update(update: ViewUpdate) {
            const forced = update.transactions.some((tr) =>
              tr.effects.some((e) => e.is(forceDecorations) || e.is(setFlashLine) || e.is(setEditingActive) || e.is(setSearchQuery) || e.is(setDragBlock)),
            );
            if (update.docChanged || update.viewportChanged || update.selectionSet || forced) {
              this.decorations = buildDecorations(update.view, {
                existingTitles: propsRef.current.existingTitles,
                searchQuery: searchPanelOpen(update.state) ? '' : propsRef.current.searchQuery,
              });
            }
          }
        },
        { decorations: (plugin) => plugin.decorations },
      );


      // Cosense-style list input: Space at line start inserts "- ";
      // Space at content start indents one level (2 spaces at line head);
      // Backspace at content start outdents, then removes the marker.
      let lastCosenseSpaceAt = 0;
      const cosenseSpace = (view: EditorView): boolean => {
        if (view.composing) return false;
        const { state } = view;
        const sel = state.selection.main;
        if (sel.from !== sel.to) return false;
        const line = state.doc.lineAt(sel.head);
        const col = sel.head - line.from;
        const listMatch = line.text.match(/^( *)([-*]|\d+\.)( +)(\[[ x]\] )?/);
        if (listMatch) {
          const contentStart = listMatch[0].length;
          if (col !== contentStart) return false;
          lastCosenseSpaceAt = Date.now();
          view.dispatch({
            changes: { from: line.from, insert: '  ' },
            selection: { anchor: sel.head + 2 },
          });
          return true;
        }
        if (col === 0) {
          lastCosenseSpaceAt = Date.now();
          view.dispatch({
            changes: { from: line.from, insert: '- ' },
            selection: { anchor: line.from + 2 },
          });
          return true;
        }
        return false;
      };
      const cosenseBackspace = (view: EditorView): boolean => {
        if (view.composing) return false;
        const { state } = view;
        const sel = state.selection.main;
        if (sel.from !== sel.to) return false;
        const line = state.doc.lineAt(sel.head);
        const col = sel.head - line.from;
        const listMatch = line.text.match(/^( *)([-*]|\d+\.)( +)(\[[ x]\] )?/);
        if (!listMatch || col !== listMatch[0].length) return false;
        const indent = listMatch[1].length;
        if (indent >= 2) {
          view.dispatch({
            changes: { from: line.from, to: line.from + 2, insert: '' },
            selection: { anchor: sel.head - 2 },
          });
        } else if (indent === 1) {
          view.dispatch({
            changes: { from: line.from, to: line.from + 1, insert: '' },
            selection: { anchor: sel.head - 1 },
          });
        } else {
          view.dispatch({
            changes: { from: line.from, to: sel.head, insert: '' },
            selection: { anchor: line.from },
          });
        }
        return true;
      };

      const enterListContinuation = (view: EditorView): boolean => {
        const { state } = view;
        const cursor = state.selection.main.head;
        if (state.selection.main.from !== state.selection.main.to) return false;
        const line = state.doc.lineAt(cursor);
        const listMatch = line.text.match(/^(\s*)([-*]|\d+\.)\s/);
        if (!listMatch) return false;
        const taskMatch = line.text.match(/^(\s*)([-*]|\d+\.)\s+\[([ x])\]\s/);
        const fullPrefix = taskMatch ? taskMatch[0] : listMatch[0];
        if (line.text.trim() === fullPrefix.trim()) {
          view.dispatch({
            changes: { from: line.from, to: cursor, insert: '' },
            selection: { anchor: line.from },
          });
          return true;
        }
        // Cursor at or before the marker (e.g. line start): plain newline,
        // no new marker — otherwise '- hoge' becomes '- - hoge'.
        if (cursor <= line.from + fullPrefix.length) {
          view.dispatch({
            changes: { from: cursor, insert: '\n' },
            selection: { anchor: cursor + 1 },
            scrollIntoView: true,
          });
          return true;
        }
        let nextPrefix = listMatch[0];
        const numMatch = listMatch[0].match(/^(\s*)(\d+)\.\s/);
        if (numMatch) nextPrefix = `${numMatch[1]}${parseInt(numMatch[2], 10) + 1}. `;
        if (taskMatch) nextPrefix = nextPrefix.trimEnd() + ' [ ] ';
        view.dispatch({
          changes: { from: cursor, insert: '\n' + nextPrefix },
          selection: { anchor: cursor + 1 + nextPrefix.length },
          scrollIntoView: true,
        });
        return true;
      };

      const selectedLineRange = (view: EditorView) => {
        const { from, to } = view.state.selection.main;
        const startLine = view.state.doc.lineAt(from);
        let endLine = view.state.doc.lineAt(to);
        if (to > from && to === endLine.from) {
          endLine = view.state.doc.line(endLine.number - 1);
        }
        return { startLine, endLine };
      };

      const toggleTaskLine = (view: EditorView): boolean => {
        const { state } = view;
        const { startLine, endLine } = selectedLineRange(view);
        if (endLine.number > startLine.number) {
          const lines = state.doc
            .sliceString(startLine.from, endLine.to)
            .split('\n');
          const insert = cycleLinesMarker(lines).join('\n');
          view.dispatch({
            changes: { from: startLine.from, to: endLine.to, insert },
            selection: { anchor: startLine.from, head: startLine.from + insert.length },
          });
          return true;
        }
        const cursor = state.selection.main.head;
        const line = state.doc.lineAt(cursor);
        const { line: newLine, cursorShift } = cycleListMarker(line.text);
        const indentLength = line.text.match(/^\s*/)![0].length;
        let newPos = cursor;
        if (cursorShift > 0) {
          if (cursor >= line.from + indentLength) newPos = cursor + cursorShift;
        } else if (cursorShift < 0) {
          if (cursor >= line.from + indentLength - cursorShift) newPos = cursor + cursorShift;
          else if (cursor > line.from + indentLength) newPos = line.from + indentLength;
        }
        view.dispatch({
          changes: { from: line.from, to: line.to, insert: newLine },
          selection: { anchor: newPos },
        });
        return true;
      };

      const completeTaskLine = (view: EditorView): boolean => {
        const { state } = view;
        const cursor = state.selection.main.head;
        const line = state.doc.lineAt(cursor);
        const result = toggleTaskCheckbox(line.text);
        if (!result) return false;
        if (!result.completed) {
          // Uncomplete: cursor stays where it is.
          view.dispatch({
            changes: { from: line.from, to: line.to, insert: result.line },
            selection: { anchor: cursor },
          });
          return true;
        }
        // Complete: cursor moves to the start of the next line
        // (creating it when this is the last line).
        const hasNext = line.number < state.doc.lines;
        const insert = result.line + (hasNext ? '' : '\n');
        view.dispatch({
          changes: { from: line.from, to: line.to, insert },
          selection: { anchor: line.from + insert.length + (hasNext ? 1 : 0) },
          scrollIntoView: true,
        });
        return true;
      };

      const mergeSelectedLines = (view: EditorView): boolean => {
        const { state } = view;
        const { startLine, endLine } = selectedLineRange(view);
        if (endLine.number <= startLine.number) return false;
        const lines = state.doc
          .sliceString(startLine.from, endLine.to)
          .split('\n');
        const insert = mergeLines(lines);
        view.dispatch({
          changes: { from: startLine.from, to: endLine.to, insert },
          selection: { anchor: startLine.from, head: startLine.from + insert.length },
          scrollIntoView: true,
        });
        return true;
      };

      const extractSelection = (view: EditorView): boolean => {
        const { from, to } = view.state.selection.main;
        if (from === to || !propsRef.current.onExtractNote) return true;
        const text = view.state.doc.sliceString(from, to);
        const title = propsRef.current.onExtractNote(text);
        if (title) {
          view.dispatch({
            changes: { from, to, insert: `[[${title}]]` },
            selection: { anchor: from + title.length + 4 },
          });
          propsRef.current.onSelectionMenu(null);
        }
        return true;
      };

      const initialSelection = propsRef.current.initialSelection;
      const clampInitial = (pos: number) =>
        Math.max(0, Math.min(pos, propsRef.current.value.length));
      const sessionNoteId = propsRef.current.currentNoteId;
      const duplicateMount = sessionNoteId ? registerEditorMount(sessionNoteId) : false;
      const extensions = [
          // iOS virtual keyboard: the Space keymap runs (inserting "- ")
          // but the keyboard still inserts its own space afterwards,
          // giving "-  ". Intercept the raw single-space insertion
          // transaction itself and turn it into the Cosense action.
          EditorState.transactionFilter.of((tr) => {
            if (!tr.docChanged || tr.isUserEvent('input.type.compose')) return tr;
            const sel = tr.startState.selection.main;
            if (sel.from !== sel.to) return tr;
            let change: { from: number; to: number; insert: string } | null = null;
            let count = 0;
            tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
              count++;
              change = { from: fromA, to: toA, insert: inserted.toString() };
            });
            if (count !== 1 || !change) return tr;
            const c = change as { from: number; to: number; insert: string };
            if (c.insert !== ' ' || c.from !== c.to || c.from !== sel.head) return tr;
            if (Date.now() - lastCosenseSpaceAt < 150) return {};
            const line = tr.startState.doc.lineAt(sel.head);
            const col = sel.head - line.from;
            const listMatch = line.text.match(/^( *)([-*]|\d+\.)( +)(\[[ x]\] )?/);
            if (listMatch && col === listMatch[0].length) {
              lastCosenseSpaceAt = Date.now();
              return {
                changes: { from: line.from, insert: '  ' },
                selection: { anchor: sel.head + 2 },
                annotations: [Transaction.userEvent.of('input.type')],
              };
            }
            if (!listMatch && col === 0) {
              lastCosenseSpaceAt = Date.now();
              return {
                changes: { from: line.from, insert: '- ' },
                selection: { anchor: line.from + 2 },
                annotations: [Transaction.userEvent.of('input.type')],
              };
            }
            return tr;
          }),
          history(),
          search({
            top: true,
            scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' }),
          }),
          EditorState.phrases.of({
            Find: '検索',
            Replace: '置換',
            next: '次へ',
            previous: '前へ',
            all: 'すべて選択',
            'match case': '大文字小文字を区別',
            regexp: '正規表現',
            'by word': '単語単位',
            replace: '置換',
            'replace all': 'すべて置換',
            close: '閉じる',
            'current match': '現在の一致',
            'on line': '行',
            'replaced match on line $': '$行目を置換しました',
            'replaced $ matches': '$件置換しました',
          }),
          drawSelection(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          indentUnit.of('  '),
          codeFolding({
            placeholderDOM: () => {
              const span = document.createElement('span');
              span.className = 'cm-fold-placeholder';
              span.textContent = '…';
              span.title = '展開';
              return span;
            },
          }),
          foldService.of((state, lineStart) =>
            foldRangeForLine(state, state.doc.lineAt(lineStart).number - 1),
          ),
          foldGutter({
            markerDOM: (open) => {
              const span = document.createElement('span');
              span.className = 'cm-fold-marker';
              span.textContent = open ? '▾' : '▸';
              return span;
            },
          }),
          placeholder('Start typing...'),
          flashLineField,
          dragBlockField,
          editingActiveField,
          decorationPlugin,
          lineEndMouseSelection,
          Prec.highest(
            keymap.of([
              {
                key: 'ArrowDown',
                run: () => popupRef.current !== null && popupHasCandidates(),
              },
              {
                key: 'ArrowUp',
                run: () => popupRef.current !== null && popupHasCandidates(),
              },
              {
                key: 'Enter',
                run: () => popupRef.current !== null && popupHasCandidates(),
              },
              {
                key: 'Tab',
                run: () => popupRef.current !== null && popupHasCandidates(),
              },
              {
                key: 'Escape',
                run: () => {
                  if (popupRef.current) {
                    setPopup(null);
                    return true;
                  }
                  return false;
                },
              },
            ]),
          ),
          keymap.of([
            { key: 'Mod-f', run: (view) => toggleNoteSearch(view) },
            { key: 'Mod-h', run: (view) => toggleNoteSearch(view, true) },
            { key: 'F3', run: findNext, shift: findPrevious },
            { key: 'Mod-g', run: findNext, shift: findPrevious },
            { key: 'Mod-b', run: (view) => wrapSelection(view, '**', '**') },
            { key: 'Mod-i', run: (view) => wrapSelection(view, '*', '*') },
            { key: 'Mod-[', run: (view) => wrapSelection(view, '[[', ']]') },
            { key: 'Mod-Shift-e', run: extractSelection },
            { key: 'Mod-Shift-c', run: toggleTaskLine },
            { key: 'Mod-ArrowUp', run: moveLineUp },
            { key: 'Alt-ArrowUp', run: moveBlock(-1) },
            { key: 'Alt-ArrowDown', run: moveBlock(1) },
            { key: 'Ctrl-ArrowLeft', run: foldParent },
            { key: 'Ctrl-ArrowRight', run: unfoldAtCursor },
            { key: 'Ctrl-.', run: toggleFold },
            { key: 'Ctrl-Enter', run: completeTaskLine },
            { key: 'Alt-Enter', run: (view) => {
                const pos = view.state.selection.main.head;
                const line = view.state.doc.lineAt(pos);
                const link = linkAtCursor(line.text, pos - line.from);
                if (!link) return false;
                if (link.kind === 'wiki') {
                  propsRef.current.onLinkClick(link.title);
                } else {
                  const hashRoute = link.url.startsWith('#/')
                    ? link.url
                    : link.url.match(/\/rhizonote\/(#\/.*)$/)?.[1];
                  if (hashRoute) window.location.hash = hashRoute;
                  else window.open(link.url, '_blank');
                }
                return true;
              } },
            { key: 'Ctrl-m', run: mergeSelectedLines },
            { key: 'Mod-ArrowDown', run: moveLineDown },
            { key: 'Tab', run: indentMore, shift: indentLess },
            { key: 'Enter', run: enterListContinuation },
            { key: 'Space', run: cosenseSpace },
            { key: 'Backspace', run: cosenseBackspace },
            { key: 'ArrowUp', run: moveVertical(false, false), shift: moveVertical(false, true) },
            { key: 'ArrowDown', run: moveVertical(true, false), shift: moveVertical(true, true) },
            ...foldKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.domEventHandlers({
            mousedown: (event, view) => {
              const target = event.target as HTMLElement;
              const foldPlaceholder = target.closest('.cm-fold-placeholder');
              if (foldPlaceholder) {
                event.preventDefault();
                const pos = view.posAtDOM(foldPlaceholder as HTMLElement);
                let range: { from: number; to: number } | null = null;
                foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
                  if (Math.abs(from - pos) <= 1 || (pos > from && pos <= to)) range = { from, to };
                });
                if (range) view.dispatch({ effects: unfoldEffect.of(range) });
                return true;
              }
              const wiki = target.closest('[data-link-title]');
              if (wiki) {
                event.preventDefault();
                propsRef.current.onLinkClick(wiki.getAttribute('data-link-title') || '');
                return true;
              }
              const link = target.closest('[data-url]');
              if (link) {
                event.preventDefault();
                const url = link.getAttribute('data-url') || '';
                // In-app hash routes (#/all?q=..., #/note/...) navigate
                // in place like wiki links, not in a new tab.
                const hashRoute = url.startsWith('#/')
                  ? url
                  : url.match(/\/rhizonote\/(#\/.*)$/)?.[1];
                if (hashRoute) window.location.hash = hashRoute;
                else window.open(url, '_blank');
                return true;
              }
              return false;
            },
            focus: (_event, view) => {
              if (!view.dom.classList.contains('cm-keyboard-closed')) {
                view.dispatch({ effects: setEditingActive.of(true) });
              }
              return false;
            },
            blur: (_event, view) => {
              view.dispatch({ effects: setEditingActive.of(false) });
              propsRef.current.onBlur();
              propsRef.current.onSelectionMenu(null);
              setPopup(null);
              return false;
            },
          }),
          EditorView.updateListener.of((update) => {
            if (propsRef.current.zen && (update.docChanged || update.selectionSet)) {
              const head = update.state.selection.main.head;
              requestAnimationFrame(() => {
                const view = update.view;
                const coords = view.coordsAtPos(head);
                if (coords) { const sc = view.dom.closest('.editor-scroll') as HTMLElement | null; if (sc) sc.scrollTop += coords.top - window.innerHeight / 2; }
              });
            }
            const isExternal = update.transactions.some(
              (tr) => tr.annotation(Transaction.userEvent) === 'external',
            );
            if (update.docChanged && searchReturnSelectionRef.current) {
              const saved = searchReturnSelectionRef.current;
              searchReturnSelectionRef.current = {
                anchor: update.changes.mapPos(saved.anchor),
                head: update.changes.mapPos(saved.head),
              };
            }
            if (update.docChanged && !isExternal) {
              const value = update.state.doc.toString();
              lastEmittedRef.current = value;
              propsRef.current.onChange(value, update.state.selection.main.head);
            }
            const foldChanged = update.transactions.some((tr) =>
              tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)),
            );
            if (foldChanged && sessionNoteId) {
              saveFoldAnchors(sessionNoteId, currentFoldAnchors(update.state));
            }
            if (update.selectionSet) {
              // Landing inside a folded range (search, task jump) opens it.
              const head = update.state.selection.main.head;
              let inside: { from: number; to: number } | null = null;
              foldedRanges(update.state).between(0, update.state.doc.length, (from, to) => {
                if (head > from && head <= to) inside = { from, to };
              });
              if (inside) {
                const range = inside;
                queueMicrotask(() => {
                  if (viewRef.current === update.view) {
                    update.view.dispatch({ effects: unfoldEffect.of(range) });
                  }
                });
              }
            }
            if (update.docChanged || update.selectionSet) {
              const { anchor, head } = update.state.selection.main;
              propsRef.current.onSelectionChange?.(anchor, head);
              if (searchPanelOpen(update.state)) {
                propsRef.current.onSelectionMenu(null);
                setPopup(null);
              } else {
                checkAutocomplete(update.view);
                reportSelectionMenu(update.view);
              }
            }
          }),
      ];

      // Restore this note's undo history (and selection, unless an explicit
      // jump target wins) from earlier in the app session, but only when
      // the content is exactly what the session was saved against.
      let state: EditorState | null = null;
      let restoredSelection = false;
      if (sessionNoteId && !duplicateMount) {
        const session = getEditorSession(sessionNoteId, propsRef.current.value);
        if (session?.stateJson) {
          try {
            state = EditorState.fromJSON(
              session.stateJson as Parameters<typeof EditorState.fromJSON>[0],
              { extensions },
              { history: historyField },
            );
            restoredSelection = true;
          } catch {
            state = null;
          }
        }
      }
      if (state && initialSelection) {
        state = state.update({
          selection: {
            anchor: clampInitial(initialSelection.anchor),
            head: clampInitial(initialSelection.head),
          },
        }).state;
        restoredSelection = false;
      } else if (state && !propsRef.current.restoreSelection && propsRef.current.searchQuery) {
        const index = propsRef.current.value
          .toLowerCase()
          .indexOf(propsRef.current.searchQuery.toLowerCase());
        if (index !== -1) {
          state = state.update({
            selection: { anchor: index, head: index + propsRef.current.searchQuery.length },
          }).state;
          restoredSelection = false;
        }
      }
      if (!state) {
        state = EditorState.create({
          doc: propsRef.current.value,
          selection: initialSelection
            ? {
                anchor: clampInitial(initialSelection.anchor),
                head: clampInitial(initialSelection.head),
              }
            : undefined,
          extensions,
        });
      }

      const view = new EditorView({ state, parent: rootRef.current });
      viewRef.current = view;
      const teardownListDrag = setupListDrag(view);

      if (sessionNoteId && !duplicateMount) {
        const anchors = loadFoldAnchors(sessionNoteId);
        if (anchors.length) {
          const lines = docLines(view.state);
          const effects = [];
          for (const anchor of anchors) {
            let seen = -1;
            for (let i = 0; i < lines.length; i++) {
              if (lines[i] === anchor.text && ++seen === anchor.occurrence) {
                const range = foldRangeForLine(view.state, i);
                if (range) effects.push(foldEffect.of(range));
                break;
              }
            }
          }
          if (effects.length) view.dispatch({ effects });
        }
      }

      if (initialSelection || restoredSelection || propsRef.current.autoFocus) {
        requestAnimationFrame(() => {
          if (viewRef.current !== view) return;
          if (restoredSelection && propsRef.current.restoreSelection) {
            view.dispatch({
              effects: EditorView.scrollIntoView(view.state.selection.main.head, {
                y: 'nearest',
              }),
            });
          }
          if (initialSelection) {
            view.dispatch({
              effects: EditorView.scrollIntoView(clampInitial(initialSelection.head), {
                y: 'nearest',
              }),
            });
          }
          if (propsRef.current.autoFocus) view.focus();
        });
      }

      // iOS keeps focus when the keyboard is dismissed, so cm-focused (and the
      // active-line highlight) would linger. Track the visual viewport: when
      // it is back to full height on a narrow screen, the keyboard is closed.
      const vv = window.visualViewport;
      // Baseline = tallest visual viewport seen (keyboard closed). Comparing
      // against window.innerHeight fails on iOS, where innerHeight shrinks
      // together with the keyboard.
      let fullHeight = vv?.height ?? window.innerHeight;
      const updateKeyboardClass = () => {
        if (vv) fullHeight = Math.max(fullHeight, vv.height);
        const keyboardClosed = window.innerWidth < 768 && (!vv || vv.height > fullHeight * 0.85);
        const wasClosed = view.dom.classList.contains('cm-keyboard-closed');
        view.dom.classList.toggle('cm-keyboard-closed', keyboardClosed);
        if (keyboardClosed !== wasClosed) {
          view.dispatch({ effects: setEditingActive.of(!keyboardClosed && view.hasFocus) });
        }
      };
      updateKeyboardClass();
      vv?.addEventListener('resize', updateKeyboardClass);
      window.addEventListener('resize', updateKeyboardClass);

      // Direct interaction means editing, whatever the viewport heuristics
      // say: tapping the editor opens the keyboard on mobile. A scroll drag
      // must not count, so only a short, near-stationary tap marks editing.
      let tapStart: { x: number; y: number; t: number } | null = null;
      const onPointerDown = (e: PointerEvent) => {
        tapStart = { x: e.clientX, y: e.clientY, t: Date.now() };
      };
      const onPointerUp = (e: PointerEvent) => {
        if (!tapStart) return;
        const moved = Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y);
        if (moved < 10 && Date.now() - tapStart.t < 500) {
          view.dispatch({ effects: setEditingActive.of(true) });
        }
        tapStart = null;
      };
      const markEditing = () => view.dispatch({ effects: setEditingActive.of(true) });
      // IME composition: checkAutocomplete is skipped while composing, and
      // the final commit does not fire a doc/selection update after the
      // composing flag clears, so candidates would stay unfiltered until
      // the next keystroke. Re-check once composition ends.
      const onCompositionEnd = () => {
        setTimeout(() => checkAutocomplete(view), 0);
      };
      view.dom.addEventListener('compositionend', onCompositionEnd);
      view.dom.addEventListener('pointerdown', onPointerDown);
      view.dom.addEventListener('pointerup', onPointerUp);
      view.dom.addEventListener('keydown', markEditing);

      return () => {
        if (sessionNoteId) {
          if (!duplicateMount) {
            saveEditorSessionState(
              sessionNoteId,
              view.state.doc.toString(),
              view.state.toJSON({ history: historyField }),
            );
          }
          unregisterEditorMount(sessionNoteId);
        }
        vv?.removeEventListener('resize', updateKeyboardClass);
        window.removeEventListener('resize', updateKeyboardClass);
        view.dom.removeEventListener('compositionend', onCompositionEnd);
        view.dom.removeEventListener('pointerdown', onPointerDown);
        view.dom.removeEventListener('pointerup', onPointerUp);
        view.dom.removeEventListener('keydown', markEditing);
        teardownListDrag();
        view.destroy();
        viewRef.current = null;
      };
      // The view is created once per mount; Editor remounts per note.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // External value changes (sync from another pane/device).
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (props.value !== current && props.value !== lastEmittedRef.current) {
        const { anchor, head } = view.state.selection.main;
        const clamp = (pos: number) => Math.min(pos, props.value.length);
        view.dispatch({
          changes: { from: 0, to: current.length, insert: props.value },
          selection: { anchor: clamp(anchor), head: clamp(head) },
          annotations: [
            Transaction.userEvent.of('external'),
            Transaction.addToHistory.of(false),
          ],
        });
        lastEmittedRef.current = props.value;
      }
    }, [props.value]);

    // Redraw decorations when titles or the search query change.
    useEffect(() => {
      const onZenToggle = () => {
        setTimeout(() => {
          const view = viewRef.current;
          if (view) {
            const coords = view.coordsAtPos(view.state.selection.main.head);
            if (coords) { const sc = view.dom.closest('.editor-scroll') as HTMLElement | null; if (sc) sc.scrollTop += coords.top - window.innerHeight / 2; }
          }
        }, 60);
      };
      window.addEventListener('rhizonote-zen-toggle', onZenToggle);
      let scrollTimer: ReturnType<typeof setTimeout> | undefined;
      const onScroll = () => {
        const el = viewRef.current?.dom.closest('.editor-scroll') as HTMLElement | null;
        if (!el) return;
        el.classList.add('zen-scrolling');
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => el.classList.remove('zen-scrolling'), 800);
      };
      const attach = setTimeout(() => (viewRef.current?.dom.closest('.editor-scroll') as HTMLElement | null)?.addEventListener('scroll', onScroll, { passive: true }), 100);
      return () => { window.removeEventListener('rhizonote-zen-toggle', onZenToggle); clearTimeout(attach); (viewRef.current?.dom.closest('.editor-scroll') as HTMLElement | null)?.removeEventListener('scroll', onScroll); };
    }, []);

    useEffect(() => {
      viewRef.current?.dispatch({ effects: forceDecorations.of(null) });
    }, [props.existingTitles, props.searchQuery]);

    // Scroll to the first search match.
    useEffect(() => {
      const view = viewRef.current;
      if (!view || !props.searchQuery) return;
      const index = view.state.doc
        .toString()
        .toLowerCase()
        .indexOf(props.searchQuery.toLowerCase());
      if (index !== -1) {
        view.dispatch({ effects: EditorView.scrollIntoView(index, { y: 'center' }) });
      }
    }, [props.searchQuery]);

    // Highlighted line (from related-notes / search navigation).
    useEffect(() => {
      const view = viewRef.current;
      if (!view || !props.highlightedLine) return;
      const lineIndex = props.highlightedLine.lineIndex;
      if (lineIndex < 0 || lineIndex >= view.state.doc.lines) return;
      const line = view.state.doc.line(lineIndex + 1);
      const timer = setTimeout(() => {
        view.dispatch({
          selection: { anchor: line.from },
          effects: [
            EditorView.scrollIntoView(line.from, { y: 'center' }),
            setFlashLine.of(lineIndex),
          ],
        });
        // Don't pop the on-screen keyboard on mobile for a jump.
        if (window.innerWidth >= 768) view.focus();
        setTimeout(() => view.dispatch({ effects: setFlashLine.of(null) }), 1600);
      }, 100);
      return () => clearTimeout(timer);
    }, [props.highlightedLine]);

    // Explicit focus requests (new note / ghost / daily note).
    useEffect(() => {
      const view = viewRef.current;
      if (!view || !props.focusSignal || !props.isActive) return;
      const timer = setTimeout(() => {
        const pos =
          props.focusSignal!.position === 'end' ? view.state.doc.length : 0;
        view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        view.focus();
      }, 50);
      return () => clearTimeout(timer);
    }, [props.focusSignal, props.isActive]);

    useImperativeHandle(ref, () => ({
      jumpToLine: (lineIndex: number) => {
        const view = viewRef.current;
        if (!view) return;
        const line = view.state.doc.line(Math.min(lineIndex + 1, view.state.doc.lines));
        view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
        view.focus();
      },
      openSearch: (replace = false) => {
        const view = viewRef.current;
        if (!view) return;
        toggleNoteSearch(view, replace);
      },
      focus: (position) => {
        const view = viewRef.current;
        if (!view) return;
        if (position) {
          view.dispatch({
            selection: { anchor: position === 'end' ? view.state.doc.length : 0 },
          });
        }
        view.focus();
      },
      getSelection: () => {
        const view = viewRef.current;
        if (!view) return null;
        const { anchor, head } = view.state.selection.main;
        return { anchor, head };
      },
      insertText: (text) => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true,
        });
        view.focus();
      },
      replaceRange: (start, end, text, cursor) => {
        const view = viewRef.current;
        if (!view) return;
        view.dispatch({
          changes: { from: start, to: end, insert: text },
          selection: { anchor: cursor ?? start + text.length },
          scrollIntoView: true,
        });
        view.focus();
      },
    }));

    const handlePopupSelect = (title: string) => {
      const view = viewRef.current;
      const current = popupRef.current;
      if (!view || !current) return;
      const cursor = view.state.selection.main.head;
      view.dispatch({
        changes: { from: current.openFrom, to: cursor, insert: `[[${title}]]` },
        selection: { anchor: current.openFrom + title.length + 4 },
      });
      setPopup(null);
      view.focus();
    };

    return (
      <div className="relative w-full" style={{ fontSize: `${props.fontSize}px` }}>
        <div ref={rootRef} />
        {popup && (
          <WikiLinkPopup
            query={popup.query}
            notes={props.linkCandidates}
            onSelect={handlePopupSelect}
            position={popup.pos}
            onClose={() => setPopup(null)}
            currentNoteId={props.currentNoteId}
          />
        )}
      </div>
    );
  },
);

export default CodeMirrorEditor;
