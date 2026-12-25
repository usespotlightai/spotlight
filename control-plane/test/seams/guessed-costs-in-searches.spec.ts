import { aSet, replayedAs, replayFor } from '@replays/domain/replays.fake-spec';
import { costsBetween } from '@replays/domain/services/cost-comparison';
import { HARNESS_CONNECTED } from '@runs/domain/value-objects/journal-entry-type';
import {
  type MeasuredRunUsage,
  RunUsage,
} from '@runs/domain/value-objects/run-usage.vo';
import { readingOf } from '@runs/infrastructure/journal/attempt-reading';
import { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-26T12:00:00Z');

// What the runs context reads from the journal of a run whose harness reported this cost.
const usageOf = (amount: number, guessed: boolean): MeasuredRunUsage => {
  const journal = new JournalBuilder(AT);

  for (const [type, facts] of [
    [
      HARNESS_CONNECTED,
      {
        protocol: 'acp/2',
        events: 1,
        session: 'session_1',
        reports: { turnUsage: true },
      },
    ],
    [
      'context.changed',
      {
        used: 1_000,
        size: 200_000,
        cost: { amount, currency: 'USD', ...(guessed ? { guessed } : {}) },
      },
    ],
  ] as const) {
    journal.take({
      type,
      message: null,
      data: Buffer.from(JSON.stringify(facts)).toString('base64'),
      at: AT,
    });
  }

  const usage = RunUsage.across([readingOf(journal, true)], []);

  if (!usage.known) {
    throw new Error(`its usage is unknown: ${usage.reason}`);
  }

  return usage;
};

const replayed = (live: boolean, cost: number, guessedTasks: number) =>
  replayedAs(
    replayFor(
      aSet(6),
      live ? 'replay_seed' : 'replay_cheap',
      live ? 'candidate_live' : 'candidate_cheap',
      null,
      live,
    ),
    () => 'completed',
    (original) => {
      const guessed = Number(original.split('_')[1]) < guessedTasks;

      // A guess that would make the config look almost free, were it taken as a price.
      return (
        usageOf(guessed ? 0.01 : cost, guessed).harnessCost?.amount ?? null
      );
    },
  ).outcome();

describe('a cost that the harness guessed, in a search for less cost', () => {
  it('is no price of its run', () => {
    expect(usageOf(2, false)).toMatchObject({
      harnessCost: { amount: 2, currency: 'USD' },
      unpricedCalls: 0,
    });
    expect(usageOf(2, true)).toMatchObject({
      harnessCost: null,
      spentCosts: [],
      unpricedCalls: 1,
    });
  });

  it('leaves its task out, and the search still compares the others', () => {
    expect(costsBetween(replayed(false, 1, 1), replayed(true, 2, 0))).toEqual({
      candidate: 1,
      baseline: 2,
      tasks: 5,
    });
    expect(costsBetween(replayed(false, 1, 0), replayed(true, 2, 1))).toEqual({
      candidate: 1,
      baseline: 2,
      tasks: 5,
    });
  });

  it('leaves the cost of a candidate unknown when all its costs are guessed', () => {
    expect(
      costsBetween(replayed(false, 1, 6), replayed(true, 2, 0)),
    ).toBeNull();
  });
});
