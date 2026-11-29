import { githubMarkdown } from '@integrations/infrastructure/webhooks/github.markdown';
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

describe('githubMarkdown', () => {
  it('keeps text with no HTML as it is, generics in prose too', () => {
    const body =
      '## Why\n\n* They give up too soon.\n* Retry `uploads` as Array<string>.';

    expect(githubMarkdown(body)).toBe(body);
  });

  it('turns the HTML of a body into markdown', () => {
    const markdown = githubMarkdown(DEPENDABOT);

    expect(markdown).not.toMatch(/<\/?[a-z]/);
    expect(markdown).toContain(
      'Bumps [@babel/core](https://github.com/babel/babel) from 7.29.7 to 8.0.10.\n\n**Release notes**',
    );
    expect(markdown).toContain('**Release notes**');
    expect(markdown).toContain('## v8.0.10 (2026-10-29)');
    expect(markdown).toContain(
      '- [#18420](https://github.com/babel/babel/pull/18420) fix(parser): improve `radix` rounding',
    );
  });

  it('keeps the markdown written between HTML blocks', () => {
    const markdown = githubMarkdown(DEPENDABOT);

    expect(markdown).toContain('**Dependabot commands**');
    expect(markdown).toContain('- `@dependabot rebase` will rebase this PR');
  });

  it('nests lists by four spaces with one space after the marker', () => {
    expect(
      githubMarkdown(
        '<ul><li>parser<ul><li>fix one</li></ul></li><li>generator</li></ul><ol start="3"><li>third</li></ol>',
      ),
    ).toBe('- parser\n    - fix one\n- generator\n\n3. third');
  });

  it('quotes a one-line blockquote, and unquotes a longer one because a Lexical quote holds no lists or headings', () => {
    expect(githubMarkdown('<blockquote><p>Soon.</p></blockquote>')).toBe(
      '> Soon.',
    );
    expect(
      githubMarkdown('<blockquote><h2>v8</h2><p>Notes</p></blockquote>'),
    ).toBe('## v8\n\nNotes');
  });

  it('drops HTML comments, as a pull request template leaves them', () => {
    expect(githubMarkdown('<!-- Say why -->\n## Why\n\nUploads fail.')).toBe(
      '## Why\n\nUploads fail.',
    );
  });

  it('leaves the line breaks of markdown beside the HTML as written', () => {
    expect(githubMarkdown('<p>Done</p>\n\nline one\nline two')).toBe(
      'Done\n\nline one\nline two',
    );
  });

  it('keeps HTML written inside code as code', () => {
    expect(
      githubMarkdown(
        '<p>Fix</p>\n\nUse `<br />` here.\n\n```html\n<p>kept</p>\n```',
      ),
    ).toBe('Fix\n\nUse `<br />` here.\n\n```html\n<p>kept</p>\n```');
  });

  it('keeps the markdown beside the HTML exactly as written', () => {
    const written = [
      '1. Run *this* and **_that_**.',
      '2. Keep snake_case, 3 * 4 and # signs.',
      '',
      '- [ ] todo',
      '- [x] done',
      '',
      '```sh',
      'npm ci',
      '',
      'npm test',
      '```',
    ].join('\n');

    expect(
      githubMarkdown(
        `<details><summary>Notes</summary></details>\n\n${written}`,
      ),
    ).toBe(`**Notes**\n\n${written}`);
  });

  it('unquotes a one-line blockquote that holds a list item or a heading', () => {
    expect(githubMarkdown('<blockquote><ul><li>a</li></ul></blockquote>')).toBe(
      '- a',
    );
    expect(githubMarkdown('<blockquote><h2>h</h2></blockquote>')).toBe('## h');
  });

  it('writes a task list in HTML with one space after the box', () => {
    expect(
      githubMarkdown(
        '<ul><li><input type="checkbox" disabled> todo</li><li><input type="checkbox" checked disabled> done</li></ul>',
      ),
    ).toBe('- [ ] todo\n- [x] done');
  });

  it('turns an HTML table into a markdown table', () => {
    expect(
      githubMarkdown(
        '<table><tr><th>Package</th><th>To</th></tr><tr><td>vite</td><td>8</td></tr></table>',
      ),
    ).toBe('| Package | To |\n| --- | --- |\n| vite | 8 |');
  });

  it('leaves out scripts and styles', () => {
    expect(
      githubMarkdown('<p>Fix</p><script>alert(1)</script><style>p{}</style>'),
    ).toBe('Fix');
  });
});
