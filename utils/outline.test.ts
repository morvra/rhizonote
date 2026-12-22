import { describe, it, expect } from 'vitest';
import { parseOutline, moveOutlineBlock } from './outline';

describe('outline', () => {
  it('parses headings and nested lists', () => {
    const items = parseOutline('# A\ntext\n- one\n  - child\n- two\n## B\n');
    expect(items.map(i => [i.kind, i.level, i.text])).toEqual([
      ['heading', 1, 'A'], ['list', 0, 'one'], ['list', 1, 'child'], ['list', 0, 'two'], ['heading', 2, 'B'],
    ]);
  });
  it('moves a list block with children and reindents', () => {
    const content = '- one\n  - child\n- two\n';
    expect(moveOutlineBlock(content, 0, 3, 1)).toBe('- two\n  - one\n    - child\n');
  });
  it('moves a heading section with its body', () => {
    const content = '# A\nbody a\n# B\nbody b\n';
    expect(moveOutlineBlock(content, 2, 0, 0)).toBe('# B\nbody b\n\n# A\nbody a');
  });
});

describe('numbered lists', () => {
  it('parses and moves numbered items', () => {
    const items = parseOutline('1. one\n2. two\n');
    expect(items.map(i => i.text)).toEqual(['one', 'two']);
    expect(moveOutlineBlock('1. one\n2. two\n', 0, 2, 0)).toBe('1. two\n2. one\n');
  });
});
