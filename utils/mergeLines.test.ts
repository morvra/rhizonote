import { describe, expect, it } from 'vitest';
import { mergeLines } from './mergeLines';

describe('mergeLines', () => {
  it('keeps additions from both sides', () => {
    const base = '## メモ\n';
    const local = '## メモ\n- 09:00 local\n';
    const remote = '## メモ\n- 08:00 remote\n';
    const merged = mergeLines(base, local, remote);
    expect(merged).toContain('- 08:00 remote');
    expect(merged).toContain('- 09:00 local');
    expect(merged.indexOf('08:00')).toBeLessThan(merged.indexOf('09:00'));
  });
  it('one side unchanged takes the other', () => {
    expect(mergeLines('a\n', 'a\n', 'a\nb\n')).toBe('a\nb\n');
    expect(mergeLines('a\n', 'a\nb\n', 'a\n')).toBe('a\nb\n');
  });
  it('removal on one side wins over untouched', () => {
    expect(mergeLines('a\nb\n', 'a\n', 'a\nb\n')).toBe('a\n');
  });
});

describe('mergeLines position preserving', () => {
  it('filled template fields stay in place', () => {
    const base = '## 生活記録\n\n天気: \n体調: \n\n## メモ\n';
    const local = '## 生活記録\n\n天気: 雨\n体調: 5\n\n## メモ\n';
    const remote = '見出し\n## 生活記録\n\n天気: \n体調: \n\n## メモ\n- 追記\n';
    const merged = mergeLines(base, local, remote);
    expect(merged.indexOf('天気: 雨')).toBeLessThan(merged.indexOf('## メモ'));
    expect(merged).toContain('見出し');
    expect(merged).toContain('- 追記');
  });
});
