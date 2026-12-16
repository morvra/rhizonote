import { describe, expect, it } from 'vitest';
import { blockRange, containingBlock, swapBlock } from './blocks';

const doc = [
  '# Title',
  'intro',
  '## A',
  '- a1',
  '  - a1x',
  '  - a1y',
  '- a2',
  '',
  '## B',
  '- b1',
  'tail',
];

describe('blockRange', () => {
  it('heading section runs to next same-level heading', () => {
    expect(blockRange(doc, 2)).toEqual({ start: 2, end: 8 });
    expect(blockRange(doc, 0)).toEqual({ start: 0, end: 11 });
  });
  it('list item includes deeper children, trims trailing blanks', () => {
    expect(blockRange(doc, 3)).toEqual({ start: 3, end: 6 });
    expect(blockRange(doc, 6)).toEqual({ start: 6, end: 7 });
  });
  it('blank lines inside children are kept', () => {
    const lines = ['- a', '  - x', '', '  - y', '- b'];
    expect(blockRange(lines, 0)).toEqual({ start: 0, end: 4 });
  });
  it('plain line is its own block', () => {
    expect(blockRange(doc, 1)).toEqual({ start: 1, end: 2 });
  });
});

describe('containingBlock', () => {
  it('child item is its own block; continuation resolves to parent', () => {
    expect(containingBlock(doc, 4)).toEqual({ start: 4, end: 5 });
    const lines = ['- a', '  continuation', '- b'];
    expect(containingBlock(lines, 1)).toEqual({ start: 0, end: 2 });
  });
  it('plain line inside a section is its own block', () => {
    expect(containingBlock(doc, 10)).toEqual({ start: 10, end: 11 });
  });
});

describe('swapBlock', () => {
  it('moves a list item with children past its next sibling', () => {
    const r = swapBlock(doc, 3, 1)!;
    expect(r.lines.slice(3, 7)).toEqual(['- a2', '- a1', '  - a1x', '  - a1y']);
    expect(r.movedStart).toBe(4);
  });
  it('moves a list item up past its previous sibling', () => {
    const r = swapBlock(doc, 6, -1)!;
    expect(r.lines.slice(3, 7)).toEqual(['- a2', '- a1', '  - a1x', '  - a1y']);
    expect(r.movedStart).toBe(3);
  });
  it('swaps heading sections wholesale', () => {
    const r = swapBlock(doc, 2, 1)!;
    expect(r.lines[2]).toBe('## B');
    expect(r.lines).toContain('## A');
    expect(r.lines.indexOf('## A')).toBeGreaterThan(r.lines.indexOf('tail'));
  });
  it('no sibling means null', () => {
    expect(swapBlock(doc, 3, -1)).toBeNull();
    expect(swapBlock(doc, 6, 1)).toBeNull();
    expect(swapBlock(doc, 8, 1)).toBeNull();
  });
  it('does not cross a parent item', () => {
    const lines = ['- a', '  - x', '- b', '  - y'];
    expect(swapBlock(lines, 1, 1)).toBeNull();
    expect(swapBlock(lines, 3, -1)).toBeNull();
  });
});

import { moveBlockOneLine, parentBlock } from './blocks';
describe('moveBlockOneLine / parentBlock', () => {
  it('moves block past one line when no sibling', () => {
    const lines = ['- a', '  - x', 'plain'];
    const r = moveBlockOneLine(lines, 0, 1)!;
    expect(r.lines).toEqual(['plain', '- a', '  - x']);
    expect(moveBlockOneLine(lines, 0, -1)).toBeNull();
  });
  it('finds parent list item and heading', () => {
    expect(parentBlock(doc, 4)).toEqual({ start: 3, end: 6 });
    expect(parentBlock(doc, 6)).toEqual({ start: 2, end: 8 });
    expect(parentBlock(doc, 2)).toEqual({ start: 0, end: 11 });
    expect(parentBlock(doc, 0)).toBeNull();
  });
});
