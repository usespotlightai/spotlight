import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import {
  ConfigChangeOutcomeLocksInMemory,
  type ConfigChangeOutcomesInMemory,
  configChangeOutcomesOf,
} from '@insights/config-change-outcomes.fake-spec';
import { endedRecord } from '@insights/runs.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const START = new Date('2026-11-01T09:00:00.000Z').getTime();
const MINUTE_MS = 60 * 1000;
const NOW = new Date('2026-11-02T09:00:00.000Z');
const CONFIGS = ['a', 'b', 'c'].map((each) => each.repeat(64));

interface PlannedRun {
  readonly runId: string;
  readonly segment: number;
  readonly fingerprint: string;
  readonly at: number;
}

const segmentsArbitrary = fc
  .array(fc.integer({ min: 1, max: 4 }), { minLength: 2, maxLength: 4 })
  .chain((sizes) =>
    fc
      .array(fc.integer({ min: 1, max: CONFIGS.length - 1 }), {
        minLength: sizes.length - 1,
        maxLength: sizes.length - 1,
      })
      .map((steps) => {
        const fingerprints = [0];

        for (const step of steps) {
          fingerprints.push(
            ((itemAt(fingerprints, fingerprints.length - 1) ?? 0) + step) %
              CONFIGS.length,
          );
        }

        let at = 0;

        return sizes.flatMap((size, segment) =>
          Array.from({ length: size }, (): PlannedRun => {
            at += 1;

            return {
              runId: `run_${String(at).padStart(2, '0')}`,
              segment,
              fingerprint: CONFIGS[fingerprints[segment] ?? 0] ?? '',
              at,
            };
          }),
        );
      }),
  );

const arrivalArbitrary = segmentsArbitrary.chain((runs) =>
  fc
    .tuple(
      fc.shuffledSubarray(runs, {
        minLength: runs.length,
        maxLength: runs.length,
      }),
      fc.array(fc.integer({ min: 0, max: 6 }), {
        minLength: runs.length,
        maxLength: runs.length,
      }),
    )
    .map(([arrival, yields]) => ({ runs, arrival, yields })),
);

const recordOf = (run: PlannedRun) =>
  endedRecord(run.runId, {
    taskId: `task_${run.runId}`,
    fingerprint: run.fingerprint,
    startedAt: new Date(START + run.at * MINUTE_MS),
    endedAt: new Date(START + run.at * MINUTE_MS + 30_000),
  });

const yielded = async (times: number): Promise<void> => {
  for (let each = 0; each < times; each++) {
    await Promise.resolve();
  }
};

const stationOf = (locks: ConfigChangeOutcomeLocksPort) => {
  const station = configChangeOutcomesOf({ locks, now: NOW });

  return {
    ...station,
    ended: (run: PlannedRun) => station.ended(recordOf(run)),
  };
};

const transitionsOf = (runs: readonly PlannedRun[]) =>
  runs
    .filter(
      (run, index) => index > 0 && runs[index - 1]?.segment !== run.segment,
    )
    .map((run) => ({
      firstRunId: run.runId,
      before: runs[runs.indexOf(run) - 1]?.fingerprint,
      after: run.fingerprint,
    }));

const changesOf = (outcomes: ConfigChangeOutcomesInMemory) =>
  [...outcomes.stored.values()]
    .map((each) => ({
      firstRunId: each.change.firstRunId.value,
      before: each.change.before,
      after: each.change.after,
    }))
    .sort((one, other) => (one.firstRunId < other.firstRunId ? -1 : 1));

describe('config change outcomes under concurrent run endings', () => {
  it('opens exactly one outcome per config change when the first runs end at the same time', async () => {
    await fc.assert(
      fc.asyncProperty(arrivalArbitrary, async ({ runs, arrival, yields }) => {
        const station = stationOf(new ConfigChangeOutcomeLocksInMemory());

        for (const run of runs) {
          await station.records.add(recordOf(run));
        }

        const endings: Promise<void>[] = [];

        for (const [index, run] of arrival.entries()) {
          endings.push(station.ended(run));
          await yielded(yields[index] ?? 0);
        }

        await Promise.all(endings);

        expect(changesOf(station.outcomes)).toEqual(transitionsOf(runs));
      }),
      { numRuns: 200 },
    );
  });

  it('opens exactly one outcome per config change, from the config just before it, when runs end in any order', async () => {
    await fc.assert(
      fc.asyncProperty(arrivalArbitrary, async ({ runs, arrival, yields }) => {
        const station = stationOf(new ConfigChangeOutcomeLocksInMemory());
        const endings: Promise<void>[] = [];

        for (const [index, run] of arrival.entries()) {
          await station.records.add(recordOf(run));
          endings.push(station.ended(run));
          await yielded(yields[index] ?? 0);
        }

        await Promise.all(endings);

        expect(changesOf(station.outcomes)).toEqual(transitionsOf(runs));
      }),
      { numRuns: 200 },
    );
  });
});
