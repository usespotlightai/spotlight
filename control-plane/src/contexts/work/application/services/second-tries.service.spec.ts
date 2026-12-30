import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RUN_FAILURE_CODES } from '@shared-kernel/domain/value-objects/run-failure-code';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SecondTries } from '@work/application/services/second-tries.service';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');

const mayFollow = (
  run: Partial<RunFacts> | null = {},
  leftSomething = false,
): Promise<boolean> =>
  new SecondTries(
    partial<RunFactsPort>({
      of: async () =>
        run
          ? [
              partial<RunFacts>({
                state: 'failed',
                failure: 'exited',
                stopRequested: false,
                ...run,
              }),
            ]
          : [],
    }),
    { leftAnything: async () => leftSomething },
  ).mayFollow(RUN);

describe('SecondTries', () => {
  it('lets another run follow only a failure that can pass by itself', async () => {
    const follows = await Promise.all(
      RUN_FAILURE_CODES.map(async (failure) =>
        (await mayFollow({ failure })) ? [failure] : [],
      ),
    );

    expect(follows.flat()).toEqual([
      'exited',
      'unfetched',
      'unprovisioned',
      'start-gate-unanswered',
      'runner-lost',
      'timed-out',
    ]);
  });

  it.each<[string, Partial<RunFacts> | null]>([
    ['nobody knows', null],
    ['was cancelled while it waited to repeat', { state: 'cancelled' }],
    ['ended well', { state: 'completed', failure: null }],
    ['failed for no known reason', { failure: null }],
    ['failed for a reason of a newer server', { failure: 'moonstruck' }],
    ['a person asked to stop', { stopRequested: true }],
  ])('lets none follow a run that %s', async (_name, run) => {
    expect(await mayFollow(run)).toBe(false);
  });

  it('lets none follow a run that left something behind', async () => {
    expect(await mayFollow({}, true)).toBe(false);
  });
});
