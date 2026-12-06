// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { markdownToSafeHtml } from '../../ui/reader/ui/MarkdownEditor';
import { withinNoteEditor } from '../../../../apps/key-office/apps/key/src/renderer/note-editing';

describe('comment Markdown rendering', () => {
  it('renders supported formatting without exposing Markdown syntax', () => {
    expect(markdownToSafeHtml('A **bold** and _quiet_ `value`')).toBe(
      '<div>A <strong>bold</strong> and <em>quiet</em> <code>value</code></div>',
    );
  });

  it('renders lists and escapes arbitrary HTML', () => {
    expect(markdownToSafeHtml('- <script>alert(1)</script>')).toBe(
      '<ul><li>&lt;script&gt;alert(1)&lt;/script&gt;</li></ul>',
    );
  });

  it('shows a comment written in the note editor as the reader\'s own comments read (R21), and the editor keeps it as typed', () => {
    const note = '*quiet* and ~~gone~~, see [the paper](https://example.org) or [[Note|my note]]\n> quoted\n* item';
    expect(markdownToSafeHtml(note, true)).toBe(
      '<div><em>quiet</em> and <del>gone</del>, see <span class="markdown-link">the paper</span> or <span class="markdown-link">my note</span></div>' +
        '<blockquote>quoted</blockquote><ul><li>item</li></ul>',
    );
    // In the plain editor (notes turned off) nothing it cannot write back is turned into markup.
    expect(markdownToSafeHtml('see [the paper](https://example.org)\n> quoted')).toBe(
      '<div>see [the paper](https://example.org)</div><div>&gt; quoted</div>',
    );
  });

  it('counts the note editor\'s menus and pickers as inside a comment card', () => {
    const menu = document.createElement('div');
    menu.className = 'ne-popover ne-url-prompt';
    const input = document.createElement('input');
    menu.append(input);
    const other = document.createElement('div');
    other.className = 'kx-pane-header';
    expect(withinNoteEditor(input)).toBe(true);
    expect(withinNoteEditor(other)).toBe(false);
    expect(withinNoteEditor(null)).toBe(false);
  });
});
