import { AppMention } from '@github/domain/services/app-mention';
import { describe, expect, it } from 'vitest';

const SLUG = 'spotlight-acme';

describe('AppMention', () => {
  it.each([
    ['@spotlight ask Juno', true],
    ['Could @Spotlight-Acme look?', true],
    ['@spotlight-other look', false],
    ['mail me@spotlight.dev', false],
    ['<!-- @spotlight --> nothing', false],
    ['> Reply `@spotlight ask Juno accept 1`\n\nno thanks', false],
    ['> @spotlight look\nI did this', false],
    ['Write `@spotlight` in a comment', false],
    ['> why?\n@spotlight look', true],
  ])('reads %s', (text, isIn) => {
    expect(AppMention.isIn(text, SLUG)).toBe(isIn);
  });

  it('drops its own name at the start', () => {
    expect(
      AppMention.withoutLeading('@spotlight-acme[bot], ask Juno why', SLUG),
    ).toBe('ask Juno why');
    expect(AppMention.withoutLeading('Hey @spotlight', SLUG)).toBe(
      'Hey @spotlight',
    );
  });

  it('knows @spotlight where the name of the App is not known', () => {
    expect(AppMention.isIn('@spotlight hi', null)).toBe(true);
  });
});
