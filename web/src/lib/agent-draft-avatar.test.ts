import { describe, expect, it } from 'vitest';

import { draftStage, moveInto } from '@/lib/agent-draft-avatar';

const draft = {
  name: 'Pip',
  settledName: 'Pip',
  refused: false,
  creating: false,
};

describe('draftStage', () => {
  it.each([
    ['no name', { name: '' }, 'unnamed'],
    ['a name that changes', { settledName: 'Pi' }, 'typing'],
    ['a name that stays', {}, 'named'],
    ['a refused name', { refused: true }, 'refused'],
    [
      'a refused name that still changes',
      { refused: true, settledName: 'Pi' },
      'typing',
    ],
    ['a creation', { creating: true }, 'creating'],
  ] as const)('knows %s', (_, change, expected) => {
    expect(draftStage({ ...draft, ...change })).toBe(expected);
  });
});

describe('moveInto', () => {
  it('hops for the first name only', () => {
    expect(moveInto('named', 'typing', false)).toBe('hop');
    expect(moveInto('named', 'typing', true)).toBeNull();
    expect(moveInto('named', 'creating', false)).toBeNull();
  });

  it('hops once when it is created', () => {
    expect(moveInto('creating', 'named', true)).toBe('hop');
    expect(moveInto('creating', 'creating', true)).toBeNull();
  });

  it('refuses a name once', () => {
    expect(moveInto('refused', 'typing', true)).toBe('refuse');
    expect(moveInto('refused', 'refused', true)).toBeNull();
  });
});
