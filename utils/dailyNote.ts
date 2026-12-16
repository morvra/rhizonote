/**
 * Parse a note title as a daily-note date using the configured format
 * (tokens YYYY, MM, DD; other characters must match literally).
 * Returns null when the title does not match or is not a real date.
 */
export function parseDailyTitle(title: string, format: string): Date | null {
  const tokens: string[] = [];
  let pattern = '';
  let rest = format;
  while (rest.length) {
    const token = ['YYYY', 'MM', 'DD'].find((t) => rest.startsWith(t));
    if (token) {
      tokens.push(token);
      pattern += token === 'YYYY' ? '(\\d{4})' : '(\\d{1,2})';
      rest = rest.slice(token.length);
    } else {
      pattern += rest[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      rest = rest.slice(1);
    }
  }
  if (!tokens.includes('YYYY') || !tokens.includes('MM') || !tokens.includes('DD')) {
    return null;
  }
  const m = title.trim().match(new RegExp(`^${pattern}$`));
  if (!m) return null;
  const parts: Record<string, number> = {};
  tokens.forEach((token, i) => {
    parts[token] = parseInt(m[i + 1], 10);
  });
  const date = new Date(parts.YYYY, parts.MM - 1, parts.DD);
  if (
    date.getFullYear() !== parts.YYYY ||
    date.getMonth() !== parts.MM - 1 ||
    date.getDate() !== parts.DD
  ) {
    return null;
  }
  return date;
}
