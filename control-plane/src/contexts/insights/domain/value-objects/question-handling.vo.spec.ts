import { QuestionHandling } from '@insights/domain/value-objects/question-handling.vo';
import { describe, expect, it } from 'vitest';

const ASKED = new Date('2026-12-29T09:00:00.000Z');
const LEFT = new Date('2026-12-29T09:05:00.000Z');

const leftAs = (
  leftBecause: 'paused' | 'too-late' | null,
  leftAt = LEFT,
): QuestionHandling =>
  QuestionHandling.of({
    askedAt: ASKED,
    agentFirst: true,
    leftAt,
    leftBecause,
  });

describe('QuestionHandling', () => {
  it('keeps one reason of two at the same moment, whichever is heard first, and one that is known', () => {
    for (const [one, other, kept] of [
      [leftAs('paused'), leftAs('too-late'), 'too-late'],
      [leftAs('paused'), leftAs(null), 'paused'],
    ] as const) {
      expect(one.with(other).leftBecause).toBe(kept);
      expect(other.with(one).leftBecause).toBe(kept);
    }
  });

  it('is another one when only the reason differs, so that it is stored', () => {
    expect(leftAs('paused').equals(leftAs(null))).toBe(false);
    expect(leftAs('paused').equals(leftAs('paused'))).toBe(true);
  });
});
