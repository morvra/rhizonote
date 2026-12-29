import { describe, expect, it } from 'vitest';
import { cycleListMarker, headingLevel, toggleTaskCheckbox, cycleLinesMarker, mergeLines, imageOnlyLine, imageRowLine, isCodeFence, tokenizeLine } from './editorTokens';

describe('tokenizeLine', () => {
  it('finds wiki links, images, links and bare URLs', () => {
    const tokens = tokenizeLine(
      'see [[Note]] ![alt](https://example.com/a.png) [label](https://example.com) https://example.org/x',
    );
    expect(tokens.map((t) => t.type)).toEqual(['wiki', 'image', 'link', 'url']);
    expect(tokens[0].title).toBe('Note');
    expect(tokens[1].url).toBe('https://example.com/a.png');
    expect(tokens[1].alt).toBe('alt');
  });

  it('finds emphasis and code spans, and does not tokenize inside code', () => {
    const tokens = tokenizeLine('**bold** *italic* ~~gone~~ `[[not a link]]`');
    expect(tokens.map((t) => t.type)).toEqual(['bold', 'italic', 'strike', 'code']);
  });

  it('reports the task checkbox range and state', () => {
    const [task] = tokenizeLine('  - [x] done [[Note]]');
    expect(task.type).toBe('task');
    expect(task.checked).toBe(true);
    expect('  - [x] done [[Note]]'.slice(task.from, task.to)).toBe('[x]');
  });

  it('returns nothing for plain text', () => {
    expect(tokenizeLine('just some words')).toEqual([]);
  });
});

describe('headingLevel / isCodeFence / imageOnlyLine', () => {
  it('detects heading levels', () => {
    expect(headingLevel('# Title')).toBe(1);
    expect(headingLevel('### Sub')).toBe(3);
    expect(headingLevel('#nospace')).toBe(0);
    expect(headingLevel('plain')).toBe(0);
  });

  it('detects code fences', () => {
    expect(isCodeFence('```ts')).toBe(true);
    expect(isCodeFence('  ```')).toBe(true);
    expect(isCodeFence('`code`')).toBe(false);
  });

  it('detects image-only lines', () => {
    expect(imageOnlyLine('![a](https://example.com/a.png)')?.url).toBe(
      'https://example.com/a.png',
    );
    expect(imageOnlyLine('text ![a](https://example.com/a.png)')).toBeNull();
    expect(imageOnlyLine('no image')).toBeNull();
  });

  it('imageRowLine finds 2+ image-only lines, linked images included', () => {
    expect(
      imageRowLine('![a](https://example.com/a.png) ![b](https://example.com/b.png)'),
    ).toEqual([
      { alt: 'a', url: 'https://example.com/a.png' },
      { alt: 'b', url: 'https://example.com/b.png' },
    ]);
    expect(
      imageRowLine('[![a](https://example.com/a.png)](https://example.com)![](https://example.com/b.png)'),
    ).toEqual([
      { alt: 'a', url: 'https://example.com/a.png', href: 'https://example.com' },
      { alt: '', url: 'https://example.com/b.png' },
    ]);
    expect(imageRowLine('![a](https://example.com/a.png)')).toBeNull();
    expect(
      imageRowLine('text ![a](https://example.com/a.png) ![b](https://example.com/b.png)'),
    ).toBeNull();
  });
});

describe('cycleListMarker', () => {
  it('cycles none -> list -> checkbox -> done -> none', () => {
    expect(cycleListMarker('buy milk').line).toBe('- buy milk');
    expect(cycleListMarker('- buy milk').line).toBe('- [ ] buy milk');
    expect(cycleListMarker('- [ ] buy milk').line).toBe('- [x] buy milk');
    expect(cycleListMarker('- [x] buy milk').line).toBe('buy milk');
  });

  it('keeps indentation and reports cursor shift', () => {
    expect(cycleListMarker('  buy milk')).toEqual({ line: '  - buy milk', cursorShift: 2 });
    expect(cycleListMarker('  - buy milk').cursorShift).toBe(4);
    expect(cycleListMarker('  - [x] buy milk')).toEqual({ line: '  buy milk', cursorShift: -6 });
  });
});

describe('toggleTaskCheckbox', () => {
  it('completes and uncompletes', () => {
    expect(toggleTaskCheckbox('- [ ] buy')).toEqual({ line: '- [x] buy', completed: true });
    expect(toggleTaskCheckbox('- [] buy')).toEqual({ line: '- [x] buy', completed: true });
    expect(toggleTaskCheckbox('  - [x] buy')).toEqual({ line: '  - [ ] buy', completed: false });
    expect(toggleTaskCheckbox('- buy')).toBeNull();
    expect(toggleTaskCheckbox('buy')).toBeNull();
  });
});

describe('cycleLinesMarker / mergeLines', () => {
  it('unifies all lines to the state after the first', () => {
    expect(cycleLinesMarker(['- a', 'b', '', '- [x] c']))
      .toEqual(['- [ ] a', '- [ ] b', '', '- [ ] c']);
    expect(cycleLinesMarker(['- [x] a', '- b'])).toEqual(['a', 'b']);
    expect(cycleLinesMarker(['  a', '  - b'])).toEqual(['  - a', '  - b']);
  });
  it('merges into one paragraph with no separator', () => {
    expect(mergeLines(['- 最初', '  - 続き', '', '  - [ ] 末尾']))
      .toBe('- 最初続き末尾');
    expect(mergeLines(['hello', 'world'])).toBe('helloworld');
  });
});
