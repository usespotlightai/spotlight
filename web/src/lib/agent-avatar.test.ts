import { describe, expect, it } from 'vitest';

import {
  type Attention,
  NO_ATTENTION,
  nextAttention,
  noticesCursor,
  POKE_SECONDS,
  squashAfter,
} from '@/lib/agent-avatar';

const box = { left: 100, top: 100, width: 40, height: 40 };

describe('noticesCursor', () => {
  it.each([
    ['over the agent', { x: 120, y: 120 }, false, true],
    ['close to it', { x: 215, y: 120 }, false, true],
    ['further away', { x: 230, y: 120 }, false, false],
    ['a little further, once it looks', { x: 230, y: 120 }, true, true],
    ['far away, once it looks', { x: 260, y: 120 }, true, false],
  ])('%s', (_, cursor, already, expected) => {
    expect(noticesCursor(cursor, box, already)).toBe(expected);
  });
});

describe('squashAfter', () => {
  it('presses an agent flat, springs back past its height and settles', () => {
    expect(squashAfter(0)).toBe(0);
    expect(squashAfter(0.08)).toBeGreaterThan(0.15);
    expect(squashAfter(0.28)).toBeLessThan(-0.04);
    expect(Math.abs(squashAfter(POKE_SECONDS))).toBeLessThan(0.01);
  });
});

describe('nextAttention', () => {
  const frame = 1 / 30;
  const right = { x: 1, y: 0 };

  const played = (
    from: Attention,
    target: typeof right | null,
    frames: number,
  ): Attention[] => {
    const all = [from];

    for (let index = 0; index < frames; index += 1) {
      all.push(nextAttention(all[index], target, false, frame));
    }

    return all;
  };
  const largestStep = (all: Attention[]) =>
    Math.max(
      ...all
        .slice(1)
        .map((each, index) =>
          Math.abs(each.looking.at - all[index].looking.at),
        ),
    );

  it('takes notice and lets go gently, and lets go more slowly', () => {
    const noticing = played(NO_ATTENTION, right, 60);
    const lettingGo = played(noticing[60], null, 90);

    expect(noticing[60].looking.at).toBeGreaterThan(0.99);
    expect(lettingGo[90].looking.at).toBeLessThan(0.01);
    expect(largestStep(noticing)).toBeLessThan(0.07);
    expect(largestStep(lettingGo)).toBeLessThan(0.04);
  });

  it('does not jump when the cursor leaves halfway', () => {
    const noticing = played(NO_ATTENTION, right, 10);
    const both = [...noticing, ...played(noticing[10], null, 30).slice(1)];

    expect(largestStep(both)).toBeLessThan(0.07);
  });
});
