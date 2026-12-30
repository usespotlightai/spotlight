import { InvalidChatMessageError } from '@work/domain/exceptions/invalid-chat-message.error';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { describe, expect, it } from 'vitest';

const LONG =
  'Plan the next milestone for qa-tidepool: maintenance on the existing code, no new features this time';

describe('ChatTitle', () => {
  it('keeps a short title whole', () => {
    expect(ChatTitle.of('  Plan how retries back off.  ').value).toBe(
      'Plan how retries back off.',
    );
  });

  it('cuts a long title after its last whole word, with an ellipsis', () => {
    const title = ChatTitle.of(LONG).value;

    expect(title).toBe(
      'Plan the next milestone for qa-tidepool: maintenance on the existing code, no…',
    );
    expect(Array.from(title).length).toBeLessThanOrEqual(80);
  });

  it('cuts a title with no space to break at, with an ellipsis', () => {
    const title = ChatTitle.of('x'.repeat(120)).value;

    expect(title).toBe(`${'x'.repeat(79)}…`);
  });

  it('keeps a title of exactly the longest length whole', () => {
    const title = `${'word '.repeat(15)}words`;

    expect(ChatTitle.of(title).value).toBe(title);
  });

  it('cuts a title one character longer than that', () => {
    expect(ChatTitle.of(`${'word '.repeat(15)}wordss`).value).toBe(
      `${'word '.repeat(14)}word…`,
    );
  });

  it('drops punctuation before the ellipsis', () => {
    expect(
      ChatTitle.of(`${'word '.repeat(14)}code, more words here`).value,
    ).toBe(`${'word '.repeat(14)}code…`);
  });

  it('cuts mid-word when the only space is in the first half', () => {
    expect(ChatTitle.of(`a ${'x'.repeat(100)}`).value).toBe(
      `a ${'x'.repeat(77)}…`,
    );
  });

  it('cuts after a long first word when the space is past the first half', () => {
    expect(ChatTitle.of(`${'x'.repeat(45)} ${'y'.repeat(50)}`).value).toBe(
      `${'x'.repeat(45)}…`,
    );
  });

  it('keeps an emoji at the cut whole', () => {
    expect(ChatTitle.of(`${'x'.repeat(78)}😀😀😀`).value).toBe(
      `${'x'.repeat(78)}😀…`,
    );
  });

  it('stays the same when read back', () => {
    const title = ChatTitle.of(LONG);

    expect(ChatTitle.of(title.value).equals(title)).toBe(true);
  });

  it('takes the first line of what opened the chat', () => {
    expect(
      ChatTitle.fromMarkdown('\n\nWhy do retries pile up?\nMore.').value,
    ).toBe('Why do retries pile up?');
  });

  it('refuses an empty title', () => {
    expect(() => ChatTitle.of('   ')).toThrow(InvalidChatMessageError);
  });

  it('reads the Markdown of a first line as plain text', () => {
    const titled = (body: string) => ChatTitle.fromMarkdown(body).value;

    expect(titled('\n## **Builds** this week\nAll green.')).toBe(
      'Builds this week',
    );
    expect(titled('**Slow deploys**\nSince Monday')).toBe('Slow deploys');
    expect(titled('- See [the log](https://ci.example.test/1) of `main`')).toBe(
      'See the log of main',
    );
    expect(titled('Fix `__init__` in ![the shot](a.png)')).toBe(
      'Fix __init__ in the shot',
    );
    expect(titled('![](a.png)\nThe page is blank')).toBe('The page is blank');
    expect(titled('Fix `items[](x)`')).toBe('Fix items[](x)');
    expect(titled('Is 3 * 4 in snake_case_name?')).toBe(
      'Is 3 * 4 in snake_case_name?',
    );
    expect(() => ChatTitle.fromMarkdown('  ')).toThrow(InvalidChatMessageError);
    expect(titled('**')).toBe('**');
  });
});
