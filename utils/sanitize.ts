import DOMPurify from 'dompurify';

// Notes may contain raw HTML (including iframe embeds) and it should render
// in preview and in Rhizoroji publishing alike. Sanitizing strips scripts,
// event handlers and javascript: URLs while keeping ordinary markup.
// Keep this policy in sync with scripts/build.js in morvra/rhizoroji.
export function sanitizeNoteHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ADD_TAGS: ['iframe', 'input'],
    ADD_ATTR: [
      'allow',
      'allowfullscreen',
      'frameborder',
      'loading',
      'target',
      'open',
      'checked',
      'disabled',
      'data-link',
      'data-task-index',
    ],
  });
}
