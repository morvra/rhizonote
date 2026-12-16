export interface MatchingLine {
  lineIndex: number;
  text: string;
}

/**
 * Query syntax: space-separated terms are AND, `OR` (or `|`)
 * separates alternatives. `"quoted phrases"` keep their spaces.
 * Example: `朝食 トースト OR 夕食` = (朝食 AND トースト) OR 夕食.
 */
export function parseQuery(query: string): string[][] {
  return query
    .split(/\s+OR\s+|\|/i)
    .map((group) => {
      const terms: string[] = [];
      const re = /"([^"]+)"|(\S+)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(group)) !== null) terms.push(m[1] ?? m[2]);
      return terms;
    })
    .filter((group) => group.length > 0);
}

function matchesGroups(text: string, groups: string[][]): boolean {
  const lower = text.toLowerCase();
  return groups.some((group) =>
    group.every((term) => lower.includes(term.toLowerCase())),
  );
}

/** Does the note (title + content) match the query? */
export function noteMatches(title: string, content: string, query: string): boolean {
  const groups = parseQuery(query);
  if (!groups.length) return true;
  return matchesGroups(`${title}\n${content}`, groups);
}

/** Lines containing a term of a satisfied group; AND terms may span lines. */
export function findMatchingLines(content: string, query: string): MatchingLine[] {
  if (!query || !content) return [];
  const groups = parseQuery(query);
  if (!groups.length) return [];
  const lowerContent = content.toLowerCase();
  const satisfied = groups.filter((group) =>
    group.every((term) => lowerContent.includes(term.toLowerCase())),
  );
  if (!satisfied.length) return [];
  const terms = [...new Set(satisfied.flat())].map((t) => t.toLowerCase());
  const out: MatchingLine[] = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const lower = lines[i].toLowerCase();
    if (terms.some((term) => lower.includes(term))) {
      out.push({ lineIndex: i, text: lines[i].trim() });
    }
  }
  return out;
}

export interface HighlightSegment {
  text: string;
  hit: boolean;
}

/** Split text into segments, marking every query term occurrence. */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const terms = [...new Set(parseQuery(query).flat())].sort(
    (a, b) => b.length - a.length,
  );
  if (!terms.length) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const segments: HighlightSegment[] = [];
  let i = 0;
  while (i < text.length) {
    const term = terms.find((t) => lower.startsWith(t.toLowerCase(), i));
    if (term) {
      segments.push({ text: text.slice(i, i + term.length), hit: true });
      i += term.length;
    } else {
      const last = segments[segments.length - 1];
      if (last && !last.hit) last.text += text[i];
      else segments.push({ text: text[i], hit: false });
      i++;
    }
  }
  return segments;
}
