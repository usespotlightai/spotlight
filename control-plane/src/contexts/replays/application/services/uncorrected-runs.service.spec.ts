import type { CorrectedRunsPort } from '@replays/application/ports/corrected-runs.port';
import type { InsightsPort } from '@replays/application/ports/insights.port';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const RUNS = [
  'run_clean',
  'run_came_back',
  'run_excused',
  'run_faulted',
  'run_conflict_only',
];

const sidesOf = (
  cameBack: readonly string[],
  conflictOnly: readonly string[] = [],
) =>
  new UncorrectedRuns(
    {
      // Every task merged in the end.
      acceptedChangesOf: async (runs) =>
        new Map(runs.map((each) => [each.value, each] as const)),
      originalOutcomes: async () =>
        new Map(RUNS.map((each) => [each, 'accepted'] as const)),
      cameBackOf: async () => new Set(cameBack),
      runNumbersOf: async (runs) =>
        new Map(runs.map((each) => [each.value, 1] as const)),
    } satisfies InsightsPort,
    {
      correctedAmong: async () => ({
        faulted: new Set(['run_faulted', ...conflictOnly]),
        awaiting: new Set(),
        conflictOnly: new Set(conflictOnly),
      }),
      correctingRepliesAmong: async () => new Map(),
    } satisfies CorrectedRunsPort,
  ).among(RUNS.map((each) => RunId.of(each)));

describe('the sides a calibration reads (R11-P3-34)', () => {
  it('puts a first run whose work came back on the sent-back side though its task merged, and one whose send-back had an outside cause on the accepted side', async () => {
    // Insights' station-success rule leaves run_excused out: the base moved under its send-back.
    const { uncorrected, sentBack } = await sidesOf(['run_came_back']);

    expect([...uncorrected].sort()).toEqual([
      'run_clean',
      'run_conflict_only',
      'run_excused',
    ]);
    expect([...sentBack].sort()).toEqual(['run_came_back', 'run_faulted']);
  });

  it('leaves a first run sent back only for a conflict with its base off both sides, though its work came back (R11-P3-47)', async () => {
    const { uncorrected, sentBack, conflictOnly } = await sidesOf(
      ['run_came_back', 'run_conflict_only'],
      ['run_conflict_only'],
    );

    expect([...uncorrected].sort()).toEqual(['run_clean', 'run_excused']);
    expect([...sentBack].sort()).toEqual(['run_came_back', 'run_faulted']);
    expect([...(conflictOnly ?? [])]).toEqual(['run_conflict_only']);
  });
});
