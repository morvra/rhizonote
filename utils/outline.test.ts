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
