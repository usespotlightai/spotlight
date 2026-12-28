import { TaggedWords } from '@work/application/rendering/tagged-words';
import { describe, expect, it } from 'vitest';

const SAID = '@Milo and @Juno: which file\n\nshould I read first?';

const read = (
  input: Partial<Parameters<typeof TaggedWords.read>[0]> = {},
): string =>
  TaggedWords.read({
    said: SAID,
    agent: 'Juno',
    tagged: ['Juno'],
    surroundings: null,
    earlier: null,
    ...input,
  });

describe('TaggedWords', () => {
  it.each([
    ['the first of several agents', { tagged: ['Juno', 'Milo'] }],
    ['another of several agents', { tagged: ['Milo', 'Juno'] }],
    ['what is written there', { surroundings: 'Bea: retries fail' }],
    ['what it missed', { earlier: 'Milo: I am on it' }],
    [
      'all of it',
      {
        tagged: ['Milo', 'Juno'],
        surroundings: 'Bea: retries fail',
        earlier: 'Milo: I am on it',
      },
    ],
  ])('leaves what the person wrote without %s', (_added, input) => {
    const body = read(input);

    expect(body.length).toBeGreaterThan(SAID.length);
    expect(TaggedWords.spokenIn(body)).toBe(SAID);
  });

  it.each([
    'Notes:\n\nAlso tagged here: the release of May.',
    'Read this.\n\nWhat you missed in this thread: nothing much.',
  ])('leaves words of a person that only start alike: %j', (said) => {
    expect(TaggedWords.spokenIn(said)).toBe(said);
  });
});
