import { describe, expect, it } from 'vitest';
import { emptySide } from './syncMerge';

describe('emptySide', () => {
  it('flags the empty side', () => {
    expect(emptySide('', 'text')).toBe('local');
    expect(emptySide('  \n ', 'text')).toBe('local');
    expect(emptySide('text', '')).toBe('remote');
  });
  it('returns null when both or neither are empty', () => {
    expect(emptySide('a', 'b')).toBeNull();
    expect(emptySide('', ' ')).toBeNull();
  });
});
