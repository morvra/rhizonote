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

import { moveListBlock } from './blocks';
describe('moveListBlock', () => {
  it('moves an item with children and grandchildren', () => {
    const lines = ['- a', '  - ax', '    - axx', '- b', '- c'];
    const r = moveListBlock(lines, 0, 5, 0)!;
    expect(r.lines).toEqual(['- b', '- c', '- a', '  - ax', '    - axx']);
    expect(r.movedStart).toBe(2);
  });
  it('reindents deeper and shallower, children keep relative depth', () => {
    const lines = ['- a', '- b', '  - bx'];
    expect(moveListBlock(lines, 1, 1, 2)!.lines).toEqual(['- a', '  - b', '    - bx']);
    const deep = ['- a', '  - b', '    - bx', '- c'];
    expect(moveListBlock(deep, 1, 4, 0)!.lines).toEqual(['- a', '- c', '- b', '  - bx']);
  });
  it('drops outside any list, between plain lines', () => {
    const lines = ['intro', '- a', '  - ax', 'middle', 'tail'];
    const r = moveListBlock(lines, 1, 4, 0)!;
    expect(r.lines).toEqual(['intro', 'middle', '- a', '  - ax', 'tail']);
  });
  it('rejects dropping into its own subtree and non-list starts', () => {
    const lines = ['- a', '  - ax', '- b'];
    expect(moveListBlock(lines, 0, 1, 2)).toBeNull();
    expect(moveListBlock(['plain', '- a'], 0, 2, 0)).toBeNull();
  });
  it('renumbers source and destination numbered groups', () => {
    const lines = ['1. a', '2. b', '3. c', '', '1. x', '2. y'];
    const r = moveListBlock(lines, 1, 6, 0)!;
    expect(r.lines).toEqual(['1. a', '2. c', '', '1. x', '2. y', '3. b']);
  });
  it('renumbers when the first item leaves or joins at the head', () => {
    const lines = ['1. a', '2. b', '3. c', '', '5. x', '6. y'];
    const r = moveListBlock(lines, 0, 4, 0)!;
    // Source fills in from 1; destination keeps its offset of 5.
    expect(r.lines).toEqual(['1. b', '2. c', '', '5. a', '6. x', '7. y']);
  });
  it('moving within one numbered group renumbers the whole group', () => {
    const lines = ['1. a', '2. b', '3. c'];
    expect(moveListBlock(lines, 0, 3, 0)!.lines).toEqual(['1. b', '2. c', '3. a']);
    expect(moveListBlock(lines, 2, 0, 0)!.lines).toEqual(['1. c', '2. a', '3. b']);
  });
  it('nested numbered children are untouched and do not break the group', () => {
    const lines = [
      '1. a',
      '   1. ax',
      '   2. ay',
      '2. b',
      '3. c',
      '',
      '7. elsewhere',
      '9. untouched offset',
    ];
    const r = moveListBlock(lines, 3, 0, 0)!;
    expect(r.lines).toEqual([
      '1. b',
      '2. a',
      '   1. ax',
      '   2. ay',
      '3. c',
      '',
      '7. elsewhere',
      '9. untouched offset',
    ]);
  });
  it('numbered item nested under a new parent renumbers that child group', () => {
    const lines = ['- p', '  1. x', '  2. y', '1. a', '2. b'];
    const r = moveListBlock(lines, 3, 3, 2)!;
    expect(r.lines).toEqual(['- p', '  1. x', '  2. y', '  3. a', '1. b']);
  });
  it('a lone numbered item dropped outside a list keeps its number', () => {
    const lines = ['1. a', '2. b', 'plain'];
    const r = moveListBlock(lines, 1, 3, 0)!;
    expect(r.lines).toEqual(['1. a', 'plain', '2. b']);
  });
});
describe('moveListBlock renumber edge cases', () => {
  it('removing a bullet between numbered groups merges and renumbers them', () => {
    const lines = ['1. a', '- x', '5. b', '6. c', 'tail'];
    const r = moveListBlock(lines, 1, 5, 0)!;
    expect(r.lines).toEqual(['1. a', '2. b', '3. c', 'tail', '- x']);
  });
  it('clamps an out-of-range insert index to the end', () => {
    expect(moveListBlock(['- a', '- b'], 0, 99, 0)!.lines).toEqual(['- b', '- a']);
  });
});
