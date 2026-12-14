// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeNoteHtml } from './sanitize';

describe('sanitizeNoteHtml', () => {
  it('keeps ordinary HTML and iframe embeds', () => {
    const html = sanitizeNoteHtml(
      '<div class="x" style="color:red">hi</div>' +
        '<iframe src="https://www.youtube.com/embed/abc" allowfullscreen></iframe>' +
        '<details open><summary>s</summary>d</details>',
    );
    expect(html).toContain('<div class="x" style="color:red">hi</div>');
    expect(html).toContain('<iframe');
    expect(html).toContain('https://www.youtube.com/embed/abc');
    expect(html).toContain('<details open="">');
  });

  it('strips scripts, event handlers and javascript: URLs', () => {
    const html = sanitizeNoteHtml(
      '<script>alert(1)</script>' +
        '<img src="x" onerror="alert(1)">' +
        '<a href="javascript:alert(1)">x</a>' +
        '<div onclick="evil()">y</div>',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('onclick');
  });

  it('keeps generated task checkboxes and wiki-link data attributes', () => {
    const html = sanitizeNoteHtml(
      '<input type="checkbox" checked data-task-index="0">' +
        '<span class="wiki-link" data-link="Note">Note</span>',
    );
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('data-task-index="0"');
    expect(html).toContain('data-link="Note"');
  });
});
