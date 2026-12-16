// Pure helpers for appending a memo line to a Rhizonote note file.
// Kept dependency-free so they can be unit-tested with plain Node.

export const pad2 = (n) => String(n).padStart(2, '0');

export const formatDateTitle = (date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

export const youtubeVideoId = (url) => {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(shorts|live|embed)\/([^/]+)/);
      if (m) return m[2];
    }
  } catch { /* not a URL */ }
  return null;
};

export const memoLine = (text, date = new Date(), pageLink = null, linkPosition = 'after') => {
  const head = `- ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const memo = text.trim();
  if (!pageLink?.url) return `${head} ${memo}`;
  const title = (pageLink.title || pageLink.url).replaceAll('[', '［').replaceAll(']', '］');
  const link = `[${title}](${pageLink.url})`;
  let line;
  if (!memo) line = `${head} ${link}`;
  else if (linkPosition === 'before') line = `${head} ${link} ${memo}`;
  else if (linkPosition === 'newline') line = `${head} ${memo}\n  ${link}`;
  else line = `${head} ${memo} ${link}`;
  // YouTube links get a thumbnail on the next line (mqdefault: true
  // aspect, small), same form the diary compilation used.
  const videoId = youtubeVideoId(pageLink.url);
  if (videoId) line += `\n![](https://img.youtube.com/vi/${videoId}/mqdefault.jpg)`;
  return line;
};

const randomId = () => Math.random().toString(36).slice(2, 11);

/** Frontmatter in exactly the shape Rhizonote itself writes. */
export const buildNoteFile = (title, body, now = Date.now()) =>
  `---\nid: ${randomId()}\ntitle: ${title}\ncreated: ${now}\nupdated: ${now}\nisBookmarked: false\nisPublished: false\n---\n\n${body}`;

/**
 * Append a line to an existing note file's content, bumping the
 * frontmatter `updated` timestamp when present.
 */
export const appendLineToNoteFile = (content, line, now = Date.now()) => {
  let next = content.replace(/^updated: \d+$/m, `updated: ${now}`);
  if (next !== '' && !next.endsWith('\n')) next += '\n';
  return `${next}${line}\n`;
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
