export interface MatchingLine {
  lineIndex: number;
  text: string;
}

/** Lines containing the query (case-insensitive), in document order. */
export function findMatchingLines(content: string, query: string): MatchingLine[] {
  if (!query || !content) return [];
  const lowerQuery = query.toLowerCase();
  const out: MatchingLine[] = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].toLowerCase().includes(lowerQuery)) {
      out.push({ lineIndex: i, text: lines[i].trim() });
    }
  }
  return out;
}

/** Split text into [before, match, after] around the first query hit. */
export function splitMatch(
  text: string,
  query: string,
): [string, string, string] | null {
  if (!query) return null;
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index === -1) return null;
  return [
    text.slice(0, index),
    text.slice(index, index + query.length),
    text.slice(index + query.length),
  ];
}
