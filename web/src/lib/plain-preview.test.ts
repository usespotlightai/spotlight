import { describe, expect, it } from 'vitest';

import { plainPreview } from '@/lib/plain-preview';

describe('plainPreview', () => {
  it('keeps the label of a link', () => {
    expect(
      plainPreview('See [acme/api#431](https://github.com/acme/api/pull/431).'),
    ).toBe('See acme/api#431.');
  });

  it('drops emphasis and code marks', () => {
    expect(
      plainPreview('The **docs lint** step and `npm test` _failed_.'),
    ).toBe('The docs lint step and npm test failed.');
  });

  it('drops heading, quote and list marks', () => {
    expect(plainPreview('# Plan\n> Note\n- one\n* two')).toBe(
      'Plan Note one two',
    );
  });

  it('keeps plain text and snake_case names', () => {
    expect(plainPreview('Which queue for retry_count * 2?')).toBe(
      'Which queue for retry_count * 2?',
    );
  });

  it('drops a heading mark that no longer starts a line', () => {
    expect(plainPreview('“## Review: send back to Implementation”')).toBe(
      '“Review: send back to Implementation”',
    );
  });

  it('drops a bold mark that lost its pair when the quote was cut', () => {
    expect(plainPreview('“Code is sound. **Finding (high): the…”')).toBe(
      '“Code is sound. Finding (high): the…”',
    );
  });

  it('keeps a hash or a pair of stars that is not a mark', () => {
    expect(plainPreview('Count (# of items) twice')).toBe(
      'Count (# of items) twice',
    );
    expect(plainPreview('Use 2 ** 3 here')).toBe('Use 2 ** 3 here');
  });

  it('keeps a hash that is part of a word or a reference', () => {
    expect(plainPreview('Fix acme/api#431 in C# code')).toBe(
      'Fix acme/api#431 in C# code',
    );
  });
});
