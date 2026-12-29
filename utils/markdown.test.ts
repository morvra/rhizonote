import { describe, expect, it } from 'vitest';
import { extractLinks, parseInline, renderMarkdown } from './markdown';

describe('extractLinks', () => {
  it('extracts wiki links in order, including Japanese titles', () => {
    expect(extractLinks('see [[Alpha]] and [[日本語ノート]]')).toEqual([
      'Alpha',
      '日本語ノート',
    ]);
  });

  it('ignores links inside code blocks and inline code', () => {
    const content = [
      '[[Real]]',
      '```',
      '[[InCodeBlock]]',
      '```',
      '`[[InInlineCode]]` and [[AlsoReal]]',
    ].join('\n');
    expect(extractLinks(content)).toEqual(['Real', 'AlsoReal']);
  });

  it('returns an empty array when there are no links', () => {
    expect(extractLinks('plain text [not a link]')).toEqual([]);
  });
});

describe('parseInline', () => {
  it('marks existing wiki links differently from ghost links', () => {
    const titles = new Set(['Exists']);
    expect(parseInline('[[Exists]]', titles)).toContain('text-indigo-600');
    expect(parseInline('[[Exists]]', titles)).toContain('data-link="Exists"');
    expect(parseInline('[[Missing]]', titles)).toContain('text-red-600');
  });

  it('renders bold, inline code, links, images and bare URLs', () => {
    expect(parseInline('**bold**')).toContain('<strong');
    expect(parseInline('`code`')).toContain('<code');
    expect(parseInline('[label](https://example.com)')).toContain(
      'href="https://example.com"',
    );
    expect(parseInline('![alt](https://example.com/a.png)')).toContain('<img');
    const linked = parseInline(
      '[![動画タイトル](https://img.youtube.com/vi/abc/hqdefault.jpg)](https://youtube.com/watch?v=abc)',
    );
    expect(linked).toContain('<a href="https://youtube.com/watch?v=abc"');
    expect(linked).toContain('<img src="https://img.youtube.com/vi/abc/hqdefault.jpg"');
    expect(linked).not.toContain('__PH_');
    expect(parseInline('see https://example.com/x')).toContain(
      '<a href="https://example.com/x"',
    );
  });
});

describe('renderMarkdown', () => {
  it('renders headings without stray characters', () => {
    const { __html } = renderMarkdown('# One\n## Two\n### Three');
    expect(__html).toContain('>One</h1>');
    expect(__html).toContain('>Two</h2>');
    expect(__html).toContain('>Three</h3>');
    expect(__html).not.toContain('$Three');
  });

  it('renders 2+ image-only lines as an image row, single/mixed unchanged', () => {
    const row = renderMarkdown(
      '![a](https://example.com/a.png) [![b](https://example.com/b.png)](https://example.com)',
    ).__html;
    expect(row).toContain('<div class="img-row">');
    expect(row).toContain('<img src="https://example.com/a.png" alt="a"');
    expect(row).toContain('<a href="https://example.com"');
    const single = renderMarkdown('![a](https://example.com/a.png)').__html;
    expect(single).not.toContain('img-row');
    const mixed = renderMarkdown(
      'text ![a](https://example.com/a.png) ![b](https://example.com/b.png)',
    ).__html;
    expect(mixed).not.toContain('img-row');
    const fenced = renderMarkdown(
      '```\n![a](https://example.com/a.png) ![b](https://example.com/b.png)\n```',
    ).__html;
    expect(fenced).not.toContain('img-row');
  });

  it('renders tasks as checkboxes with a stable index', () => {
    const { __html } = renderMarkdown('- [ ] todo\n- [x] done');
    expect(__html).toContain('data-task-index="0"');
    expect(__html).toContain('data-task-index="1"');
    expect(__html).toContain('checked');
    expect(__html).toContain('line-through');
  });

  it('escapes HTML inside code blocks', () => {
    const { __html } = renderMarkdown('```\n<script>alert(1)</script>\n```');
    expect(__html).toContain('&lt;script&gt;');
    expect(__html).not.toContain('<script>');
  });

  it('renders a table with a header row', () => {
    const { __html } = renderMarkdown('| A | B |\n|---|---|\n| 1 | 2 |');
    expect(__html).toContain('<table');
    expect(__html).toContain('>A</th>');
    expect(__html).toContain('>2</td>');
  });


  it('escapes HTML inside inline code but passes raw HTML through', () => {
    expect(parseInline('`<div>`')).toContain('&lt;div&gt;');
    // Raw HTML renders on purpose; sanitizeNoteHtml strips the dangerous parts.
    expect(renderMarkdown('<div class="x">hi</div>').__html).toContain(
      '<div class="x">hi</div>',
    );
  });

  it('emits <br> for blank lines only between paragraphs', () => {
    expect(renderMarkdown('a\n\nb').__html).toContain('<br>');
    expect(renderMarkdown('a\n\n## head\n\nb').__html).not.toContain('<br>');
    expect(renderMarkdown('a\n\n- item\n\nb').__html).not.toContain('<br>');
    expect(renderMarkdown('\n\na\n\n').__html).not.toContain('<br>');
  });

  it('renders lists, blockquotes and horizontal rules', () => {
    const { __html } = renderMarkdown('- item\n> quote\n---');
    expect(__html).toContain('list-disc');
    expect(__html).toContain('<blockquote');
    expect(__html).toContain('<hr');
  });
});
