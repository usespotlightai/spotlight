import { describe, expect, it } from 'vitest';

import {
  draftStage,
  MOVE_SECONDS,
  moveInto,
  type Moves,
  offsetAt,
  startMove,
} from '@/lib/agent-draft-avatar';

const NOTHING = { yaw: 0, lift: 0, smile: 0, squash: 0, size: 1 };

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
    ['a refused name', { refused: true, settledName: 'Pi' }, 'refused'],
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

describe('moves', () => {
  it.each(['arrive', 'hop', 'turn', 'refuse'] as const)(
    'ends %s where the agent stood, without a jump',
    (move) => {
      const moves = startMove(new Map(), move, 0);
      const last = offsetAt(moves, MOVE_SECONDS[move] - 0.001);

      expect(offsetAt(moves, MOVE_SECONDS[move])).toEqual(NOTHING);
      expect(Math.sin(last.yaw)).toBeCloseTo(0, 1);
      expect(Math.cos(last.yaw)).toBeCloseTo(1, 1);
      expect(last.lift).toBeCloseTo(0, 1);
      expect(last.smile).toBeCloseTo(0, 1);
      expect(last.squash).toBeCloseTo(0, 1);
      expect(last.size).toBeCloseTo(1, 1);
    },
  );

  it('grows an agent that arrives from nothing, past its size', () => {
    const moves = startMove(new Map(), 'arrive', 0);
    const sizes = Array.from(
      { length: 40 },
      (_, frame) => offsetAt(moves, frame / 40).size,
    );

    expect(sizes[0]).toBeLessThan(0.02);
    expect(Math.max(...sizes)).toBeGreaterThan(1.05);
  });

  it('does not start a move again before it ends', () => {
    const first: Moves = startMove(new Map(), 'turn', 0);

    expect(startMove(first, 'turn', 0.5).get('turn')).toBe(0);
    expect(startMove(first, 'turn', 2).get('turn')).toBe(2);
  });
});
