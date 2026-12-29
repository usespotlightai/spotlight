import { describe, expect, it } from 'vitest';

import {
  type Mention,
  mentionsAny,
  mentionsFor,
  typedMention,
} from '@/lib/mention';

const agent = (name: string): Mention => ({
  kind: 'agent',
  id: name,
  name,
  look: { shape: 'flower', color: '#F19D3A' },
});
const person = (name: string): Mention => ({
  kind: 'person',
  id: name,
  name,
  image: null,
});

const TEAM = [person('Juan Jimenez'), agent('Juno'), agent('Zoë-2')];

const namesFor = (typed: string) =>
  mentionsFor(typed, TEAM).map((each) => each.name);

describe('typedMention', () => {
  it.each([
    ['@', ''],
    ['@Ju', 'Ju'],
    ['Please ask @Zoë-2', 'Zoë-2'],
    ['(@Ju', 'Ju'],
  ])('reads the name in “%s”', (text, name) => {
    expect(typedMention(text)).toBe(name);
  });

  it.each(['', 'Juno', 'ada@example', '@Juno ', 'acme/@scope'])(
    'finds no name in “%s”',
    (text) => {
      expect(typedMention(text)).toBeNull();
    },
  );
});

describe('mentionsFor', () => {
  it('offers everyone at the @, agents first', () => {
    expect(namesFor('')).toEqual(['Juno', 'Zoë-2', 'Juan Jimenez']);
  });

  it('finds a name by the start of any of its words, whatever the case', () => {
    expect(namesFor('ju')).toEqual(['Juno', 'Juan Jimenez']);
    expect(namesFor('jim')).toEqual(['Juan Jimenez']);
    expect(namesFor('uno')).toEqual([]);
  });
});

describe('mentionsAny', () => {
  it.each(['@Juno', 'Can you look, @juno?', '(@Zoë-2)'])(
    'finds an agent in “%s”',
    (text) => {
      expect(mentionsAny(text, TEAM)).toBe(true);
    },
  );

  it.each(['', 'Juno', '@Jun', '@Junos', 'ada@juno', '@Milo'])(
    'finds none in “%s”',
    (text) => {
      expect(mentionsAny(text, TEAM)).toBe(false);
    },
  );
});
