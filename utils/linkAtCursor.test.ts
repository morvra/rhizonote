import { describe, expect, it } from 'vitest';
import { linkAtCursor } from './linkAtCursor';

describe('linkAtCursor', () => {
  it('finds wiki links', () => {
    expect(linkAtCursor('see [[Rhizonote]] here', 8)).toEqual({ kind: 'wiki', title: 'Rhizonote' });
    expect(linkAtCursor('see [[Rhizonote]] here', 2)).toBeNull();
  });
  it('finds markdown and bare urls', () => {
    expect(linkAtCursor('[x](https://example.com)', 3)).toEqual({ kind: 'url', url: 'https://example.com' });
    expect(linkAtCursor('go https://example.com now', 6)).toEqual({ kind: 'url', url: 'https://example.com' });
  });
});
