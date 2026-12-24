import {
  holdsHtml,
  markdownFromHtml,
} from '@integrations/infrastructure/webhooks/github.markdown';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

const DEPENDABOT = [
  'Bumps [@babel/core](https://github.com/babel/babel) from 7.29.7 to 8.0.10.',
  '<details>',
  '<summary>Release notes</summary>',
  '<p><em>Sourced from <a href="https://github.com/babel/babel/releases">@babel/core\'s releases</a>.</em></p>',
  '<blockquote>',
  '<h2>v8.0.10 (2026-10-29)</h2>',
  '<ul>',
  '<li><a href="https://github.com/babel/babel/pull/18420">#18420</a> fix(parser): improve <code>radix</code> rounding</li>',
  '</ul>',
  '</blockquote>',
  '</details>',
  '<details>',
  '<summary>Dependabot commands</summary>',
  '<br />',
  '',
  'You can trigger Dependabot actions:',
  '- `@dependabot rebase` will rebase this PR',
  '</details>',
].join('\n');

describe('markdownFromHtml', () => {
  it('turns the HTML of a body into markdown', () => {
    const markdown = markdownFromHtml(DEPENDABOT);

    expect(markdown).not.toMatch(/<\/?[a-z]/);
    expect(markdown).toContain(
      'Bumps [@babel/core](https://github.com/babel/babel) from 7.29.7 to 8.0.10.',
    );
    expect(markdown).toContain('**Release notes**');
    expect(markdown).toContain('## v8.0.10 (2026-10-29)');
    expect(markdown).toContain(
      '- [#18420](https://github.com/babel/babel/pull/18420) fix(parser): improve `radix` rounding',
    );
  });

  it('keeps the markdown written between HTML blocks', () => {
    const markdown = markdownFromHtml(DEPENDABOT);

    expect(markdown).toContain('**Dependabot commands**');
    expect(markdown).toContain('- `@dependabot rebase` will rebase this PR');
  });

  it('nests lists by four spaces with one space after the marker', () => {
    expect(
      markdownFromHtml(
        '<ul><li>parser<ul><li>fix one</li></ul></li><li>generator</li></ul><ol start="3"><li>third</li></ol>',
      ),
    ).toBe('- parser\n    - fix one\n- generator\n\n3. third');
  });

  it('quotes a one-line blockquote, and unquotes a longer one because a Lexical quote holds no lists or headings', () => {
    expect(markdownFromHtml('<blockquote><p>Soon.</p></blockquote>')).toBe(
      '> Soon.',
    );
    expect(
      markdownFromHtml('<blockquote><h2>v8</h2><p>Notes</p></blockquote>'),
    ).toBe('## v8\n\nNotes');
  });

  it('drops HTML comments, as a pull request template leaves them', () => {
    expect(markdownFromHtml('<!-- Say why -->\n## Why\n\nUploads fail.')).toBe(
      '## Why\n\nUploads fail.',
    );
  });

  it('keeps single line breaks, as GitHub shows them', () => {
    expect(markdownFromHtml('<p>Done</p>\n\nline one\nline two')).toBe(
      'Done\n\nline one  \nline two',
    );
  });

  it('keeps HTML written inside code as code', () => {
    expect(
      markdownFromHtml(
        '<p>Fix</p>\n\nUse `<br />` here.\n\n```html\n<p>kept</p>\n```',
      ),
    ).toBe('Fix\n\nUse `<br />` here.\n\n```html\n<p>kept</p>\n```');
  });

  it('turns an HTML table into a markdown table', () => {
    expect(
      markdownFromHtml(
        '<table><tr><th>Package</th><th>To</th></tr><tr><td>vite</td><td>8</td></tr></table>',
      ),
    ).toBe('| Package | To |\n| --- | --- |\n| vite | 8 |');
  });

  it('leaves out scripts and styles', () => {
    expect(
      markdownFromHtml('<p>Fix</p><script>alert(1)</script><style>p{}</style>'),
    ).toBe('Fix');
  });

  it('numbers a list of many items quickly', () => {
    const list = `<ol start="3">${'<li>a'.repeat(26_000)}</ol>`;

    expect(
      cpuMsOf(() => {
        expect(markdownFromHtml(list)).toMatch(
          /^3\. a\n4\. a\n[^]*\n26002\. a$/,
        );
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});

describe('holdsHtml', () => {
  it.each([
    '<br>',
    'a <br/> b',
    '</details>',
    '<A HREF="x">x</A>',
    '<a\nhref="x">x</a>',
    '<!-- Say why',
    '<a title="<b">',
  ])('finds it in %j', (text) => {
    expect(holdsHtml(text)).toBe(true);
  });

  it.each([
    '## Why\n\n* Retry `uploads` as Array<string>.',
    'a < b and b > a',
    '<a href="x"',
    '> <a href="x"',
    '<abbr>',
    '',
  ])('finds none in %j', (text) => {
    expect(holdsHtml(text)).toBe(false);
  });

  it('looks through a long text of tags without an end quickly', () => {
    expect(
      cpuMsOf(() => {
        expect(holdsHtml('<a '.repeat(80_000))).toBe(false);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
