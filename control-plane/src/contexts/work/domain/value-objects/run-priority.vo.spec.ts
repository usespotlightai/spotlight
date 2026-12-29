import { InvalidRunPriorityError } from '@work/domain/exceptions/invalid-run-priority.error';
import { RunPriority } from '@work/domain/value-objects/run-priority.vo';
import { describe, expect, it } from 'vitest';

const chat = (waitedForByAPerson: boolean, waitedForByAQuestion: boolean) =>
  RunPriority.forChat({ waitedForByAPerson, waitedForByAQuestion });

describe('RunPriority', () => {
  it.each([1, 2, 499, 500, 1_000, 5_000])(
    'puts a person before a question, and a question before a station %i steps down its line',
    (depth) => {
      const station = RunPriority.forTask(depth);

      expect(chat(true, false).isHigherThan(chat(false, true))).toBe(true);
      expect(chat(false, true).isHigherThan(station)).toBe(true);
      expect(station.isHigherThan(chat(false, false))).toBe(true);
      expect(chat(false, false).isHigherThan(RunPriority.trial)).toBe(true);
    },
  );

  it('lets a person go first who waits together with a question', () => {
    expect(chat(true, true)).toEqual(chat(true, false));
  });

  it('puts the station nearer the end of its line first', () => {
    expect(RunPriority.forTask(2).isHigherThan(RunPriority.forTask(1))).toBe(
      true,
    );
  });

  // Servers of the version before this one compare them with their own.
  it('keeps the numbers that queued runs have', () => {
    expect(
      [
        chat(true, false),
        chat(false, false),
        RunPriority.forTask(3),
        RunPriority.trial,
      ].map(({ value }) => value),
    ).toEqual([1_000, 0, 3, -1]);
  });

  it('takes no depth that is not a whole number', () => {
    expect(() => RunPriority.forTask(1.5)).toThrow(InvalidRunPriorityError);
  });
});
