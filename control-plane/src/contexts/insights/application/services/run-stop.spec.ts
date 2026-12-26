import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runStopOf } from '@insights/application/services/run-stop';
import {
  RUN_ENDINGS,
  type RunEnding,
} from '@insights/domain/value-objects/run-ending';
import { RUN_FAILURE_CODES } from '@shared-kernel/domain/value-objects/run-failure-code';
import { describe, expect, it } from 'vitest';

const BACKFILL = readFileSync(
  join(
    __dirname,
    '../../../../../drizzle/20261128163525_backfill_run_fact_left_out.sql',
  ),
  'utf8',
);

// No run had ended usage-limited, unfetched, credential-rejected or secrets-not-allowed when the backfill ran: Runs named those failures later (R10-36, R11-P3-1, R11-P3-14).
const NAMED_LATER: readonly string[] = [
  'usage-limited',
  'unfetched',
  'credential-rejected',
  'secrets-not-allowed',
];
const KNOWN_AT_BACKFILL = RUN_FAILURE_CODES.filter(
  (each) => !NAMED_LATER.includes(each),
);

const WHEN = /WHEN "(ended_as|failure)" = '([^']+)' THEN '([^']+)'/g;

const backfilled = (ending: RunEnding, failure: string | null): string | null =>
  [...BACKFILL.matchAll(WHEN)].find(
    ([, column, value]) => (column === 'ended_as' ? ending : failure) === value,
  )?.[3] ?? null;

describe('runStopOf', () => {
  it.each<[RunEnding, string | null, string]>([
    ['failed', 'refused', 'refused'],
    ['failed', 'unprepared', 'setup'],
    ['failed', 'unprovisioned', 'infrastructure'],
    ['exhausted', 'start-gate-unanswered', 'infrastructure'],
    ['exhausted', 'runner-lost', 'infrastructure'],
    ['failed', 'usage-limited', 'infrastructure'],
    ['failed', 'credential-rejected', 'infrastructure'],
    ['failed', 'secrets-not-allowed', 'infrastructure'],
    ['cancelled', 'cancelled', 'cancelled'],
    ['cancelled', null, 'cancelled'],
    ['failed', 'exited', 'work'],
    ['exhausted', 'timed-out', 'work'],
    ['cancelled', 'timed-out', 'work'],
  ])(
    'says a run that ended %s (%s) stopped for %s, as Runs says',
    (ending, failure, stop) => {
      expect(runStopOf({ ending, failure })).toBe(stop);
    },
  );

  it.each<[RunEnding, string | null]>([
    ['superseded', 'superseded'],
    ['stopped', null],
    ['completed', null],
  ])('says a run that ended %s (%s) did not stop', (ending, failure) => {
    expect(runStopOf({ ending, failure })).toBeNull();
  });
});

describe('the backfill of run facts stored before Runs classified their endings', () => {
  // Maintenance's rule leaves out every stop outside the run's own work (outside-cause).
  const leftOut = (
    ending: RunEnding,
    failure: string | null,
  ): string | null => {
    const stop = runStopOf({ ending, failure });

    return stop === 'work' ? null : stop;
  };

  it('leaves out exactly the runs Runs would leave out', () => {
    for (const ending of RUN_ENDINGS) {
      // Runs named no failure on a cancelled run then: it names one only for a run whose agent timed out first.
      for (const failure of ending === 'cancelled'
        ? [null]
        : [null, ...KNOWN_AT_BACKFILL]) {
        expect(
          backfilled(ending, failure),
          `${ending} ${failure ?? 'no failure'}`,
        ).toBe(leftOut(ending, failure));
      }
    }
  });
});
