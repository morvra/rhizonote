import { describe, expect, it } from 'vitest';
import { findMatchingLines, highlightSegments, noteMatches, parseQuery } from './searchLines';

describe('parseQuery', () => {
  it('space is AND, OR and | separate alternatives, quotes keep phrases', () => {
    expect(parseQuery('朝食 トースト OR 夕食')).toEqual([['朝食', 'トースト'], ['夕食']]);
    expect(parseQuery('a|b c')).toEqual([['a'], ['b', 'c']]);
    expect(parseQuery('"hello world" test')).toEqual([['hello world', 'test']]);
  });
});

describe('findMatchingLines / noteMatches', () => {
  const content = '# 2026-12-16\n- 朝食: トースト\n- 体調: 良い\n- 夕食: 味噌汁';
  it('AND terms may be on different lines; both lines are listed', () => {
    expect(findMatchingLines(content, '朝食 トースト').map(l => l.lineIndex)).toEqual([1]);
    expect(findMatchingLines(content, '朝食 味噌汁').map(l => l.lineIndex)).toEqual([1, 3]);
    expect(findMatchingLines(content, '朝食 寿司')).toEqual([]);
  });
  it('OR matches either', () => {
    expect(findMatchingLines(content, '朝食 OR 夕食').map(l => l.lineIndex)).toEqual([1, 3]);
  });
  it('noteMatches spans title and content', () => {
    expect(noteMatches('2026-12-16', content, '2026 朝食')).toBe(true);
    expect(noteMatches('x', content, '朝食 味噌汁')).toBe(true);
    expect(noteMatches('x', content, '朝食 寿司')).toBe(false);
  });
});

describe('highlightSegments', () => {
  it('marks every term', () => {
    expect(highlightSegments('- 朝食: トースト', '朝食 トースト')).toEqual([
      { text: '- ', hit: false },
      { text: '朝食', hit: true },
      { text: ': ', hit: false },
      { text: 'トースト', hit: true },
    ]);
  });
});
