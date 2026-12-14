// Pure helpers for appending a memo line to a Rhizonote note file.
// Kept dependency-free so they can be unit-tested with plain Node.

export const pad2 = (n) => String(n).padStart(2, '0');

export const formatDateTitle = (date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

export const memoLine = (text, date = new Date(), pageLink = null) => {
  const parts = [text.trim()];
  if (pageLink?.url) {
    const title = (pageLink.title || pageLink.url).replaceAll('[', '［').replaceAll(']', '］');
    parts.push(`[${title}](${pageLink.url})`);
  }
  return `- ${pad2(date.getHours())}:${pad2(date.getMinutes())} ${parts.filter(Boolean).join(' ')}`;
};

const randomId = () => Math.random().toString(36).slice(2, 11);

/** Frontmatter in exactly the shape Rhizonote itself writes. */
export const buildNoteFile = (title, body, now = Date.now()) =>
  `---\nid: ${randomId()}\ntitle: ${title}\ncreated: ${now}\nupdated: ${now}\nisBookmarked: false\nisPublished: false\n---\n\n${body}`;

/**
 * Append a line to an existing note file's content, bumping the
 * frontmatter `updated` timestamp when present.
 */
export const appendLineToNoteFile = (content, line, now = Date.now()) =>
  insertLineToNoteFile(content, line, 'end', '', now);

/**
 * Insert a line into a note file at the configured position:
 *   'end'     - end of the note (default)
 *   'top'     - right after the frontmatter
 *   'heading' - directly under the first line matching `heading`
 *               (exact line text, e.g. "## Memo"); falls back to 'end'
 *               when the heading is not found.
 * The frontmatter `updated` timestamp is bumped when present.
 */
export const insertLineToNoteFile = (content, line, position = 'end', heading = '', now = Date.now()) => {
  const next = content.replace(/^updated: \d+$/m, `updated: ${now}`);
  const lines = next.split('\n');

  if (position === 'top') {
    let at = 0;
    if (lines[0] === '---') {
      const close = lines.indexOf('---', 1);
      if (close !== -1) at = close + 1;
    }
    // Skip blank lines after the frontmatter, then insert before the body.
    while (at < lines.length && lines[at].trim() === '') at++;
    lines.splice(at, 0, line);
    return lines.join('\n');
  }

  if (position === 'heading' && heading.trim()) {
    const at = lines.findIndex((l) => l.trim() === heading.trim());
    if (at !== -1) {
      lines.splice(at + 1, 0, line);
      return lines.join('\n');
    }
  }

  let end = next;
  if (end !== '' && !end.endsWith('\n')) end += '\n';
  return `${end}${line}\n`;
};

/** Expand the daily-note template placeholders. */
export const expandDailyTemplate = (template, date = new Date()) => {
  const shift = (days) => {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
  };
  return template
    .replaceAll('{{title}}', formatDateTitle(date))
    .replaceAll('{{yesterday}}', formatDateTitle(shift(-1)))
    .replaceAll('{{tomorrow}}', formatDateTitle(shift(1)))
    .replaceAll('{{today-short}}', `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`);
};

export const DEFAULT_DAILY_TEMPLATE =
  '<< [[{{yesterday}}]] | [[{{today-short}}]] | [[{{tomorrow}}]] >>\n\n';
