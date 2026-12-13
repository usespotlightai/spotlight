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
  'run_awaiting',
  'run_never_kept',
  'run_conflict_only',
];

const sidesOf = (
  cameBack: readonly string[],
  conflictOnly: readonly string[] = [],
) =>
  new UncorrectedRuns(
    {
      // Every task's work was kept at its station in the end, by Insights' rule, but run_never_kept's.
      acceptedChangesOf: async (runs) =>
        new Map(
          runs
            .filter((each) => each.value !== 'run_never_kept')
            .map((each) => [each.value, each] as const),
        ),
      originalOutcomes: async () =>
        new Map(RUNS.map((each) => [each, 'accepted'] as const)),
      cameBackOf: async () => new Set(cameBack),
      runNumbersOf: async (runs) =>
        new Map(runs.map((each) => [each.value, 1] as const)),
    } satisfies InsightsPort,
    {
      correctedAmong: async () => ({
        faulted: new Set(['run_faulted', ...conflictOnly]),
        awaiting: new Set(['run_awaiting']),
        conflictOnly: new Set(conflictOnly),
      }),
      correctingRepliesAmong: async () => new Map(),
    } satisfies CorrectedRunsPort,
  ).among(RUNS.map((each) => RunId.of(each)));

describe('the sides a calibration reads (R11-P3-34)', () => {
  it('sends back a run its station failed that a correction faults, never one whose send-back had an outside cause', async () => {
    // Insights' station-success rule fails run_faulted for its correction and leaves run_excused out: the base moved under its send-back.
    const { uncorrected, sentBack } = await sidesOf([
      'run_came_back',
      'run_faulted',
    ]);

    expect([...uncorrected].sort()).toEqual([
      'run_clean',
      'run_conflict_only',
      'run_excused',
    ]);
    expect([...sentBack]).toEqual(['run_faulted']);
  });

  it('leaves a run whose work came back with nothing faulting its own change off both sides, as unattributed (R11-P3-49)', async () => {
    // The line moved run_came_back back for checks that failed in an outage: Insights fails it at its station, but no correction faults its change.
    const { uncorrected, sentBack, unattributed } = await sidesOf([
      'run_came_back',
      'run_faulted',
    ]);

    expect([...uncorrected, ...sentBack]).not.toContain('run_came_back');
    expect([...(unattributed ?? [])]).toEqual(['run_came_back']);
  });

  it('keeps a run off both sides while its correction waits to be classified, and a task whose work its station never kept', async () => {
    const { uncorrected, sentBack } = await sidesOf([]);

    expect([...uncorrected, ...sentBack]).not.toContain('run_awaiting');
    expect([...uncorrected, ...sentBack]).not.toContain('run_never_kept');
  });

  it('leaves a first run sent back only for a conflict with its base off both sides, though its work came back (R11-P3-47)', async () => {
    // Insights fails run_conflict_only at its station: a conflict with the base is still the run's to rebase.
    const { uncorrected, sentBack, conflictOnly } = await sidesOf(
      ['run_came_back', 'run_faulted', 'run_conflict_only'],
      ['run_conflict_only'],
    );

    expect([...uncorrected].sort()).toEqual(['run_clean', 'run_excused']);
    expect([...sentBack]).toEqual(['run_faulted']);
    expect([...(conflictOnly ?? [])]).toEqual(['run_conflict_only']);
  });
});

describe('a person’s send-back on calibration’s sides (R11-P3-49 follow-up)', () => {
  // Insights reads both runs as sent back by a person, and their work came back. run_noted carried a note, which Maintenance records as a correction faulting the run; run_bare carried no note, correction or classified mistake.
  const RUNS_SENT_BACK = ['run_noted', 'run_bare'];
  const sides = () =>
    new UncorrectedRuns(
      {
        acceptedChangesOf: async (runs) =>
          new Map(runs.map((each) => [each.value, each] as const)),
        originalOutcomes: async () =>
          new Map(RUNS_SENT_BACK.map((each) => [each, 'sent-back'] as const)),
        cameBackOf: async () => new Set(RUNS_SENT_BACK),
        runNumbersOf: async (runs) =>
          new Map(runs.map((each) => [each.value, 1] as const)),
      } satisfies InsightsPort,
      {
        correctedAmong: async () => ({
          faulted: new Set(['run_noted']),
          awaiting: new Set(),
          conflictOnly: new Set(),
        }),
        correctingRepliesAmong: async () => new Map(),
      } satisfies CorrectedRunsPort,
    ).among(RUNS_SENT_BACK.map((each) => RunId.of(each)));

  it('reads a no-note send-back as unattributed, off both sides', async () => {
    const { uncorrected, sentBack, unattributed } = await sides();

    expect([...uncorrected, ...sentBack]).not.toContain('run_bare');
    expect([...(unattributed ?? [])]).toEqual(['run_bare']);
  });

  it('keeps a send-back a correction faults on the sent-back side', async () => {
    const { sentBack } = await sides();

    expect([...sentBack]).toEqual(['run_noted']);
  });
});
