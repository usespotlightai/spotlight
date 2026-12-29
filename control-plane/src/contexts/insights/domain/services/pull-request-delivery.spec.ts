import { flowFrom } from '@insights/domain/services/flow';
import {
  type HeadlineCounts,
  headlineFrom,
} from '@insights/domain/services/headline';
import type { PullRequestDelivery } from '@insights/domain/services/pull-request-delivery';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const PERIOD = InsightsPeriod.of('7d', NOW);
const COUNTS: HeadlineCounts = {
  runs: 0,
  tasks: 0,
  spend: null,
  unpriced: 0,
  mixedCurrencies: false,
  actions: 0,
  people: [],
};

const NO_WORK = { stations: [], inbox: [] };

const mergedCounts = (all: readonly PullRequestDelivery[]) => {
  const headline = headlineFrom(COUNTS, all, PERIOD.current);
  const flow = flowFrom(
    { current: NO_WORK, previous: NO_WORK, deliveries: all },
    PERIOD,
  );

  return {
    headline,
    flow: flow.delivery.merged,
  };
};

describe('pull requests merged', () => {
  it('counts the merged pull request of a task whose other pull request closed unmerged', () => {
    const closedAt = new Date('2026-11-19T10:00:00.000Z');
    const pullRequestOf = (number: number, merged: boolean) => ({
      taskId: 'task_1',
      pullRequest: `https://github.com/acme/api/pull/${number}`,
      openedAt: new Date('2026-11-18T10:00:00.000Z'),
      firstReviewAt: null,
      closedAt,
      merged,
      taskOpenedAt: new Date('2026-11-18T09:00:00.000Z'),
    });

    const { headline, flow } = mergedCounts([
      pullRequestOf(1, true),
      pullRequestOf(2, false),
    ]);

    expect(headline).toMatchObject({
      mergedPullRequests: 1,
      closedPullRequests: 1,
      mergeRate: 0.5,
      mergedTaskIds: ['task_1'],
    });
    expect(flow).toBe(1);
  });
});
