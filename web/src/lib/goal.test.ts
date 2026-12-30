import { describe, expect, it } from 'vitest';

import {
  awaitsDecision,
  changedTerms,
  goalStatusOf,
  taskStatusOf,
} from '@/lib/goal';
import {
  ACHIEVED,
  PROPOSED,
  RATE_LIMITS,
  WANTS_MORE,
} from '@/mocks/world/goals';

describe('goalStatusOf', () => {
  it('says how far a goal is, or that it waits for a person', () => {
    expect(
      [
        PROPOSED,
        { ...RATE_LIMITS, tasks: [] },
        RATE_LIMITS,
        WANTS_MORE,
        ACHIEVED,
      ].map(goalStatusOf),
    ).toEqual([
      'Waiting for approval',
      'In progress',
      '1 of 3 tasks done',
      'Waiting for approval',
      'Done',
    ]);
    expect(awaitsDecision(ACHIEVED)).toBe(false);
  });
});

describe('taskStatusOf', () => {
  it('says what a task waits for, and leaves the station to others', () => {
    const [done] = RATE_LIMITS.tasks;
    const finished = { ...done, state: 'finished' as const };

    expect(RATE_LIMITS.tasks.map(taskStatusOf)).toEqual([
      'Done',
      null,
      'Waits for another task',
    ]);
    expect(
      taskStatusOf({ ...finished, openPullRequests: ['https://x.test/1'] }),
    ).toBe('Awaiting merge');
    expect(taskStatusOf(finished)).toBe('Done');
  });
});

describe('changedTerms', () => {
  it('finds only what would change, whatever the order of the lines', () => {
    const { terms } = RATE_LIMITS;
    const two = { ...terms, lineIds: ['a', 'b'] };

    expect(changedTerms(terms, WANTS_MORE.wantedTerms ?? terms)).toEqual({
      doneWhen: false,
      lines: true,
      budget: true,
    });
    expect(changedTerms(two, { ...two, lineIds: ['b', 'a'] }).lines).toBe(
      false,
    );
  });
});
