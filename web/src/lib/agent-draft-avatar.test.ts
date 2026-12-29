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
  it('hops for a new name, and not again when a creation failed', () => {
    expect(moveInto('named', 'typing')).toBe('hop');
    expect(moveInto('named', 'creating')).toBeNull();
    expect(moveInto('named', 'named')).toBeNull();
  });

  it('hops once when it is created', () => {
    expect(moveInto('creating', 'named')).toBe('hop');
    expect(moveInto('creating', 'creating')).toBeNull();
  });

  it('refuses a name once', () => {
    expect(moveInto('refused', 'typing')).toBe('refuse');
    expect(moveInto('refused', 'refused')).toBeNull();
  });
});
