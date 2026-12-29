import { describe, expect, it } from 'vitest';

import {
  MOVE_SECONDS,
  type Moves,
  offsetAt,
  startMove,
} from '@/lib/agent-moves';

const NOTHING = { yaw: 0, lift: 0, smile: 0, squash: 0, size: 1 };

describe('moves', () => {
  it.each(['arrive', 'hop', 'restyle', 'refuse'] as const)(
    'ends %s where the agent stood, without a jump',
    (move) => {
      const moves = startMove(new Map(), move, 0);
      const last = offsetAt(moves, MOVE_SECONDS[move] - 0.001);

      expect(offsetAt(moves, MOVE_SECONDS[move])).toEqual(NOTHING);
      expect(last.yaw).toBeCloseTo(0, 1);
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
    const first: Moves = startMove(new Map(), 'restyle', 0);

    expect(startMove(first, 'restyle', 0.2).get('restyle')).toBe(0);
    expect(startMove(first, 'restyle', 2).get('restyle')).toBe(2);
  });
});
