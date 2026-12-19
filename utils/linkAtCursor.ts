export type LinkTarget = { kind: 'wiki'; title: string } | { kind: 'url'; url: string };

// Find a link containing the cursor position within one line of text.
export function linkAtCursor(line: string, col: number): LinkTarget | null {
  const wiki = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = wiki.exec(line))) {
    if (col >= m.index && col <= m.index + m[0].length) {
      return { kind: 'wiki', title: m[1].split('|')[0].trim() };
    }
  }
  const md = /\[([^\]]*)\]\((https?:\/\/[^)\s]+|#\/[^)\s]*)\)/g;
  while ((m = md.exec(line))) {
    if (col >= m.index && col <= m.index + m[0].length) {
      return { kind: 'url', url: m[2] };
    }
  }
  const bare = /https?:\/\/[^\s)\]]+/g;
  while ((m = bare.exec(line))) {
    if (col >= m.index && col <= m.index + m[0].length) {
      return { kind: 'url', url: m[0] };
    }
  }
  return null;
}
