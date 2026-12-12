import { inertBlock } from '@memory/application/rendering/inert-markdown';
import { describe, expect, it } from 'vitest';

describe('agent text in a pull request body', () => {
  it('sits in a fenced block, so mentions and closing keywords in it do nothing', () => {
    expect(inertBlock('Fixes #12, ask @octocat')).toBe(
      '```\nFixes #12, ask @octocat\n```',
    );
  });

  it('takes a fence longer than any run of backticks in the text, so the text cannot close it', () => {
    expect(inertBlock('Run ```npm test``` first\n````')).toBe(
      '`````\nRun ```npm test``` first\n````\n`````',
    );
  });

  it('indents every line under a list item', () => {
    expect(inertBlock('one\ntwo', '  ')).toBe('  ```\n  one\n  two\n  ```');
  });
});
