import {
  callOutputTrailOf,
  FAILURE_LINES,
  failureLinesOf,
  headAndTail,
  isOmittedMark,
  TRAIL_CUT,
} from '@shared-kernel/domain/call-output';
import { describe, expect, it } from 'vitest';

const linesOf = (count: number, width = 40): string[] =>
  Array.from({ length: count }, (_, index) =>
    `line ${index} `.padEnd(width, 'x'),
  );

describe('the output of a call, as a trail keeps it', () => {
  it('keeps whole lines of the head and the tail with the omitted mark on its own line', () => {
    const lines = linesOf(200);
    const cut = headAndTail(lines.join('\n'), TRAIL_CUT).split('\n');
    const marks = cut.filter(isOmittedMark);

    expect(cut.join('\n').length).toBeLessThanOrEqual(TRAIL_CUT.limit + 40);
    expect(marks).toHaveLength(1);
    expect(cut.filter((each) => !isOmittedMark(each))).toEqual(
      expect.arrayContaining([lines[0], lines[199]]),
    );
    expect(
      cut.every((each) => isOmittedMark(each) || lines.includes(each)),
    ).toBe(true);
  });

  it('cuts a single line longer than the budget and still puts the mark on its own line', () => {
    for (const text of [
      'y'.repeat(5_000),
      `${'y'.repeat(5_000)}\nError: boom`,
      `start\n${'y'.repeat(5_000)}`,
    ]) {
      const cut = headAndTail(text, TRAIL_CUT).split('\n');

      expect(cut.filter(isOmittedMark)).toHaveLength(1);
      expect(
        cut.every((each) => !each.includes('omitted') || isOmittedMark(each)),
      ).toBe(true);
    }
  });

  it('keeps the failure lines of the whole output, the first and the last ones, each cut to a line', () => {
    const failures = Array.from(
      { length: 100 },
      (_, index) => `Error: case ${index} ${'z'.repeat(400)}`,
    );
    const text = [...linesOf(50), ...failures, 'PASS src/a.test.js'].join('\n');
    const kept = failureLinesOf(text);

    expect(kept).toHaveLength(FAILURE_LINES.first + FAILURE_LINES.last);
    expect(kept[0]?.startsWith('Error: case 0 ')).toBe(true);
    expect(kept[kept.length - 1]?.startsWith('Error: case 99 ')).toBe(true);
    expect(kept.every((each) => each.length <= FAILURE_LINES.length)).toBe(
      true,
    );
    expect(callOutputTrailOf(text).failureLines).toEqual(kept);
  });
});
