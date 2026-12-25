import { aSet, replayedAs, replayFor } from '@replays/domain/replays.fake-spec';
import { costsBetween } from '@replays/domain/services/cost-comparison';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { describe, expect, it } from 'vitest';

type Cost = Parameters<typeof replayedAs>[2];

const outcome = (
  cost: Cost,
  { tasks = 6, repeats = 1, currency = 'USD', live = false } = {},
): ReplayOutcome =>
  replayedAs(
    replayFor(
      aSet(tasks),
      live ? 'replay_seed' : 'replay_terse',
      live ? 'candidate_live' : 'candidate_terse',
      null,
      live,
      repeats,
    ),
    () => 'completed',
    cost,
    currency,
  ).outcome();

const exceptOn =
  (cost: number, ...unpriced: string[]) =>
  (original: string): number | null =>
    unpriced.includes(original) ? null : cost;

describe('costsBetween', () => {
  it('compares what a run cost on every task when each run has a price', () => {
    expect(costsBetween(outcome(1), outcome(2, { live: true }))).toEqual({
      candidate: 1,
      baseline: 2,
      tasks: 6,
    });
  });

  it('leaves a task without a price on one side out of both sides, so that a dear task cannot make the other side look dearer', () => {
    const dear = (cost: number) => (original: string) =>
      original === 'original_0' ? 100 : cost;

    expect(
      costsBetween(
        outcome(dear(3)),
        outcome(exceptOn(2, 'original_0'), { live: true }),
      ),
    ).toEqual({ candidate: 3, baseline: 2, tasks: 5 });
    expect(
      costsBetween(
        outcome(exceptOn(3, 'original_0')),
        outcome(dear(2), { live: true }),
      ),
    ).toEqual({ candidate: 3, baseline: 2, tasks: 5 });
  });

  it('keeps a task by its priced repeats when only one repeat has no price', () => {
    const seed = outcome(
      (original, repeat) =>
        original === 'original_0' && repeat === 2 ? null : 2,
      { live: true, repeats: 3 },
    );

    expect(costsBetween(outcome(1), seed)).toEqual({
      candidate: 1,
      baseline: 2,
      tasks: 6,
    });
  });

  it('knows no cost once missing prices leave fewer tasks than a comparison needs', () => {
    const seed = outcome(exceptOn(2, 'original_0', 'original_1'), {
      live: true,
    });

    expect(costsBetween(outcome(1), seed)).toBeNull();
    expect(costsBetween(outcome(null), outcome(2, { live: true }))).toBeNull();
  });

  it('still compares a small set on all its tasks when none lacks a price', () => {
    expect(
      costsBetween(
        outcome(1, { tasks: 3 }),
        outcome(2, { tasks: 3, live: true }),
      ),
    ).toEqual({ candidate: 1, baseline: 2, tasks: 3 });
  });

  it('compares no costs in two currencies', () => {
    expect(
      costsBetween(outcome(1, { currency: 'EUR' }), outcome(2, { live: true })),
    ).toBeNull();
  });
});
