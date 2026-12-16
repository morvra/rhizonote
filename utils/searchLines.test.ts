import { describe, expect, it } from 'vitest';
import { findMatchingLines, splitMatch } from './searchLines';

describe('findMatchingLines', () => {
  it('returns matching lines with indexes, case-insensitive', () => {
    const content = '# 2026-12-16\n- 朝食: トースト\n- 体調: 良い\n- 夕食: 味噌汁';
    expect(findMatchingLines(content, '食')).toEqual([
      { lineIndex: 1, text: '- 朝食: トースト' },
      { lineIndex: 3, text: '- 夕食: 味噌汁' },
    ]);
    expect(findMatchingLines('Hello\nworld', 'hello')).toEqual([
      { lineIndex: 0, text: 'Hello' },
    ]);
    expect(findMatchingLines(content, '')).toEqual([]);
  });
});

describe('splitMatch', () => {
  it('splits around the first hit', () => {
    expect(splitMatch('- 朝食: トースト', '朝食')).toEqual(['- ', '朝食', ': トースト']);
    expect(splitMatch('abc', 'x')).toBeNull();
  });
});
