import {
  type GoalTaskFacts,
  goalStandingOf,
  goalTaskState,
} from '@work/domain/services/goal-task-standing';
import { describe, expect, it } from 'vitest';

const task = (over: Partial<GoalTaskFacts> = {}): GoalTaskFacts => ({
  finishedAt: null,
  blockedBy: [],
  completed: false,
  openPullRequests: [],
  ...over,
});

const finished = { finishedAt: new Date('2026-12-30T09:00:00.000Z') };
const unmerged = { openPullRequests: ['https://github.com/acme/api/pull/7'] };

describe('goalTaskState', () => {
  it('tells a task whose agents are done from one at Completed', () => {
    expect(
      [
        task({ blockedBy: ['task_1'] }),
        task(),
        task(finished),
        task({ ...finished, completed: true }),
      ].map(goalTaskState),
    ).toEqual(['waits', 'open', 'finished', 'completed']);
  });
});

describe('goalStandingOf', () => {
  it('counts what is open, and what only a merge is missing for', () => {
    expect(
      goalStandingOf({
        tasks: [
          task(unmerged),
          task({ ...finished, ...unmerged }),
          task(finished),
          task({ ...finished, ...unmerged, completed: true }),
        ],
        starting: 1,
        spentDollars: 3,
      }),
    ).toEqual({ spentDollars: 3, openTasks: 2, awaitingMerge: 1 });
  });
});
