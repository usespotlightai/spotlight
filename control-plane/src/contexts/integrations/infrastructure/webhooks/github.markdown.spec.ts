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

  it.each([
    ['line breaks', '<br>', ''],
    ['line breaks in a list item', '<br>', '<ul><li>a'],
    ['blank characters', '\u00a0', '<p>a'],
    ['empty lines in code', '\n', '<pre>a'],
  ])('converts many %s quickly', (_, each, start) => {
    const text = `${start}${each.repeat(65_000 / each.length)}b`;

    expect(
      cpuMsOf(() => {
        expect(markdownFromHtml(text)).toMatch(/b$/);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it('keeps no more than 500 spaces in a row, and reads them quickly', () => {
    const spaced = (spaces: number) =>
      markdownFromHtml(`<p>Fix</p>\n\n\`\`\`\na${' '.repeat(spaces)}b\n\`\`\``);

    expect(spaced(499)).toContain(`a${' '.repeat(499)}b`);
    expect(
      cpuMsOf(() => {
        expect(spaced(65_000)).toBe(spaced(500));
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it.each(['![**http://', '.__', '~1. ', 'a**b', '*|-'])(
    'reads many starts of an emphasis with no end quickly: %s',
    (start) => {
      expect(
        cpuMsOf(() => {
          markdownFromHtml(`<br>\n\n${start.repeat(65_000 / start.length)}`);
        }),
      ).toBeLessThan(LINEAR_WITHIN_MS);
    },
  );

  it('links each address in a long paragraph whole', () => {
    const address = 'someone.with.a.name@example.com';
    const text = `words and ${address} `.repeat(200);

    expect(markdownFromHtml(text)).toBe(
      `words and [${address}](mailto:${address}) `.repeat(200).trim(),
    );
  });

  it('keeps an emphasis of up to 2,000 characters, and the text of a longer one', () => {
    const words = (many: number) => 'word '.repeat(many).trim();

    expect(markdownFromHtml(`**${words(390)}** a`)).toBe(`**${words(390)}** a`);
    expect(markdownFromHtml(`**${words(500)}** a`)).toContain(words(500));
  });

  it('converts what is nested 200 levels deep and refuses more', () => {
    const nested = (levels: number) =>
      `${'<div>'.repeat(levels)}a${'</div>'.repeat(levels)}`;

    expect(markdownFromHtml(nested(200))).toBe('a');
    expect(() => markdownFromHtml(nested(201))).toThrow(
      'is nested more than 200 levels deep',
    );
    expect(markdownFromHtml('<p>a'.repeat(300))).toMatch(/^a(\n\na)+$/);
  });

  it('refuses a text of tags without an end quickly', () => {
    expect(
      cpuMsOf(() => {
        expect(() => markdownFromHtml('<div>'.repeat(13_000))).toThrow(
          'is nested more than 200 levels deep',
        );
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it.each([
    ['<canvas>a</canvas><p>b</p>', 'a\n\nb'],
    ['a</canvas><p>b</p>', 'a\n\nb'],
    ['<p>Use `</canvas>` here</p>', 'Use \\`\\` here'],
  ])('converts %j whole', (text, markdown) => {
    expect(markdownFromHtml(text)).toBe(markdown);
  });

  it('converts a text around a drawing of many shapes', () => {
    const drawing = `<svg>${'<path d="M0 0"/>'.repeat(300)}</svg>`;

    expect(markdownFromHtml(`<b>a</b> ${drawing} b`)).toMatch(/^\*\*a\*\*.*b$/);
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
