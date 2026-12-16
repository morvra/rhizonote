import { describe, expect, it } from 'vitest';
import { parseDailyTitle } from './dailyNote';

describe('parseDailyTitle', () => {
  it('parses YYYY-MM-DD', () => {
    const d = parseDailyTitle('2026-12-20', 'YYYY-MM-DD')!;
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 20]);
  });
  it('rejects non-dates and impossible dates', () => {
    expect(parseDailyTitle('hello', 'YYYY-MM-DD')).toBeNull();
    expect(parseDailyTitle('2026-02-30', 'YYYY-MM-DD')).toBeNull();
    expect(parseDailyTitle('2026-12-20 memo', 'YYYY-MM-DD')).toBeNull();
  });
  it('supports other formats', () => {
    const d = parseDailyTitle('2026/12/20', 'YYYY/MM/DD')!;
    expect(d.getDate()).toBe(20);
  });
});
