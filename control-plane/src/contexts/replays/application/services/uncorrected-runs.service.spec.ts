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
      laterRunsOf: async () => new Map(),
    } satisfies InsightsPort,
    {
      correctedAmong: async () => ({
        faulted: new Set(['run_faulted', ...conflictOnly]),
        awaiting: new Set(['run_awaiting']),
        conflictOnly: new Set(conflictOnly),
        conflictAfterDone: new Set(),
        sentBackByPerson: new Set(),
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
        laterRunsOf: async () => new Map(),
      } satisfies InsightsPort,
      {
        correctedAmong: async () => ({
          faulted: new Set(['run_noted']),
          awaiting: new Set(),
          conflictOnly: new Set(),
          conflictAfterDone: new Set(),
          sentBackByPerson: new Set(),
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

describe("a person's send-back of a later run on calibration's sides (R11-P1-76)", () => {
  // qa-tidepool #837 at r11-c's Implementation: the first run went on unfaulted, and a person asked the second run for the CHANGELOG.md line; the station kept the fourth run's work.
  const sides = (kept: string) =>
    new UncorrectedRuns(
      {
        acceptedChangesOf: async (runs) =>
          new Map(runs.map((each) => [each.value, RunId.of(kept)] as const)),
        originalOutcomes: async () => new Map(),
        cameBackOf: async () => new Set(),
        runNumbersOf: async (runs) =>
          new Map(runs.map((each) => [each.value, 1] as const)),
        laterRunsOf: async () =>
          new Map([['582dc7fe', ['5f66a1f5', '2a927e27', '57d634da']]]),
      } satisfies InsightsPort,
      {
        // Maintenance answers only for the runs it is asked about.
        correctedAmong: async (runs) => ({
          faulted: new Set(),
          awaiting: new Set(),
          conflictOnly: new Set(),
          conflictAfterDone: new Set(),
          sentBackByPerson: new Set(
            runs
              .map((each) => each.value)
              .filter((each) => each === '5f66a1f5'),
          ),
        }),
        correctingRepliesAmong: async () => new Map(),
      } satisfies CorrectedRunsPort,
    ).among([RunId.of('582dc7fe')]);

  it("asks Maintenance about the first run's later runs, and reads it on the sent-back side", async () => {
    const { uncorrected, sentBack } = await sides('57d634da');

    expect([...uncorrected]).toEqual([]);
    expect([...sentBack]).toEqual(['582dc7fe']);
  });

  it('keeps it accepted when its station kept its own work', async () => {
    const { uncorrected, sentBack } = await sides('582dc7fe');

    expect([...uncorrected]).toEqual(['582dc7fe']);
    expect([...sentBack]).toEqual([]);
  });
});
