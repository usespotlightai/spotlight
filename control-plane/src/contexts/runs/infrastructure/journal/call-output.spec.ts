import {
  FAILURE_LINES,
  failureLinesOf,
  headAndTail,
  TRAIL_CUT,
  trailOutputOf,
} from '@runs/infrastructure/journal/call-output';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

const OMITTED = /^… \d+ lines? omitted …$/;

const linesOf = (count: number, width = 40): string[] =>
  Array.from({ length: count }, (_, index) =>
    `line ${index} `.padEnd(width, 'x'),
  );

describe('the output of a call, as a trail keeps it', () => {
  it('keeps whole lines of the head and the tail with the omitted mark on its own line', () => {
    const lines = linesOf(200);
    const cut = headAndTail(lines.join('\n'), TRAIL_CUT).split('\n');
    const marks = cut.filter((each) => OMITTED.test(each));

    expect(cut.join('\n').length).toBeLessThanOrEqual(TRAIL_CUT.limit + 40);
    expect(marks).toHaveLength(1);
    expect(cut.filter((each) => !OMITTED.test(each))).toEqual(
      expect.arrayContaining([lines[0], lines[199]]),
    );
    expect(
      cut.every((each) => OMITTED.test(each) || lines.includes(each)),
    ).toBe(true);
  });

  it.each([0, 1])(
    'keeps no half of an emoji at either cut, %i in',
    (before) => {
      const cut = trailOutputOf('x'.repeat(before) + '🚀'.repeat(5_000));

      expect(`${cut.head}${cut.tail}`).not.toMatch(/\p{Surrogate}/u);
      expect(cut.tail).toMatch(/^(?:🚀)+$/u);
    },
  );

  it('cuts a single line longer than the budget and still puts the mark on its own line', () => {
    for (const text of [
      'y'.repeat(5_000),
      `${'y'.repeat(5_000)}\nError: boom`,
      `start\n${'y'.repeat(5_000)}`,
    ]) {
      const cut = headAndTail(text, TRAIL_CUT).split('\n');

      expect(cut.filter((each) => OMITTED.test(each))).toHaveLength(1);
      expect(
        cut.every((each) => !each.includes('omitted') || OMITTED.test(each)),
      ).toBe(true);
    }
  });

  it('gives the head, the count of omitted lines and the tail apart, with no mark in either', () => {
    const lines = linesOf(200);
    const output = trailOutputOf(lines.join('\n'));
    const kept = [...output.head.split('\n'), ...output.tail.split('\n')];

    expect(kept.every((each) => lines.includes(each))).toBe(true);
    expect(kept.length + output.omittedLines).toBe(lines.length);
    expect(output.tail.split('\n').pop()).toBe(lines[199]);
    expect(trailOutputOf('Error: boom')).toEqual({
      head: 'Error: boom',
      omittedLines: 0,
      tail: '',
      failureLines: ['Error: boom'],
    });
  });

  it('keeps the failure lines of the whole output, the first and the last ones, each cut to a line', () => {
    const failures = Array.from(
      { length: 300 },
      (_, index) => `Error: case ${index} ${'z'.repeat(400)}`,
    );
    const text = [...linesOf(50), ...failures, 'PASS src/a.test.js'].join('\n');
    const kept = failureLinesOf(text);

    expect(kept).toHaveLength(FAILURE_LINES.first + FAILURE_LINES.last);
    expect(kept[0]?.startsWith('Error: case 0 ')).toBe(true);
    expect(kept[kept.length - 1]?.startsWith('Error: case 299 ')).toBe(true);
    expect(kept.every((each) => each.length <= FAILURE_LINES.length)).toBe(
      true,
    );
    expect(trailOutputOf(text).failureLines).toEqual(kept);
  });

  it('keeps a line for its words in any case, but for its codes only in capitals', () => {
    expect(
      failureLinesOf(
        [
          'ERROR in ./src/a.ts',
          'npm error code ELIFECYCLE',
          'error TS2345: wrong',
          'Exiting.',
          'Environment loaded from /app/.env',
          'line1000 ok',
          'Each child in a list should have a key',
        ].join('\n'),
      ),
    ).toEqual([
      'ERROR in ./src/a.ts',
      'npm error code ELIFECYCLE',
      'error TS2345: wrong',
    ]);
  });

  it('finds the failures in a line with many arrows quickly', () => {
    const line = ' > a'.repeat(60_000);

    expect(
      cpuMsOf(() => {
        expect(failureLinesOf(line)).toEqual([]);
        expect(failureLinesOf(`${line} FAILED`)).toHaveLength(1);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });

  it('finds the failures in a line with many links to lints quickly', () => {
    const line = 'rust-clippy/'.repeat(40_000);

    expect(
      cpuMsOf(() => {
        expect(failureLinesOf(line)).toHaveLength(1);
        expect(failureLinesOf(`${line}master#a`)).toHaveLength(1);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
