import { describe, expect, it } from 'vitest';

import { nonEmpty } from '@/lib/non-empty';
import {
  cellOf,
  configFingerprint,
  countedColumnsOf,
  type FingerprintGroup,
  hasRuns,
  outcomePartsOf,
  outcomeTone,
  recentRuns,
  runSpent,
  type StationRunOutcome,
  type StationTally,
  stationTableColumns,
  resolutionLabel,
  TYPICAL_COUNTED,
} from '@/lib/station-insights';
import { partial } from '@/test/partial';

describe('runSpent', () => {
  it('shows a dash where a run cost nothing known', () => {
    expect(runSpent(null)).toBe('–');
    expect(
      runSpent({
        ms: 1,
        steps: 1,
        errors: 0,
        contextTokens: null,
        cost: null,
        currency: null,
      }),
    ).toBe('–');
  });
});

describe('recentRuns', () => {
  const group = (fingerprint: string | null, ...runIds: string[]) =>
    partial<FingerprintGroup>({
      fingerprint,
      runs: runIds.map((runId, at) =>
        partial<StationRunOutcome>({
          runId,
          endedAt: `2026-10-0${at + 1}T00:00:00.000Z`,
        }),
      ),
    });

  it('lists only the live config, in the listing’s start order', () => {
    expect(
      recentRuns(
        [group('a', 'run_4', 'run_3', 'run_2'), group('b', 'run_1')],
        2,
      ).map((run) => run.runId),
    ).toEqual(['run_4', 'run_3']);
  });

  it('lists nothing before any run carried a config', () => {
    expect(recentRuns([group(null, 'run_1')], 5)).toEqual([]);
  });
});

describe('hasRuns', () => {
  const group = (fingerprint: string | null, ...runIds: string[]) =>
    partial<FingerprintGroup>({
      fingerprint,
      runs: runIds.map((runId) => partial<StationRunOutcome>({ runId })),
    });

  it('counts runs in any group, with or without a config', () => {
    expect(hasRuns([group(null, 'run_1')])).toBe(true);
    expect(hasRuns([group('a', 'run_1')])).toBe(true);
  });

  it('says no runs when every group is empty', () => {
    expect(hasRuns([])).toBe(false);
    expect(hasRuns([group('a')])).toBe(false);
  });
});

describe('countedColumnsOf', () => {
  it('keeps the counts the server marks counted, and always runs, cost and times', () => {
    const labels = countedColumnsOf({
      failed: true,
      stopped: false,
      checksPassed: false,
      checksFailed: false,
      accepted: true,
      sentBack: false,
      passed: false,
      merged: false,
      cancelled: false,
    }).map((column) => column.label);

    expect(labels).toEqual([
      'Runs',
      'Failed',
      'Success',
      'Work came back',
      'Accepted',
      'Cost',
      'Median',
      'p90',
    ]);
  });
});

describe('stationTableColumns', () => {
  it('leaves the checks, stops, passes and the slowest tenth to the station view', () => {
    expect(
      stationTableColumns({
        failed: true,
        stopped: true,
        checksPassed: true,
        checksFailed: true,
        accepted: true,
        sentBack: true,
        passed: true,
        merged: true,
        cancelled: false,
      }).map((column) => column.label),
    ).toEqual([
      'Runs',
      'Failed',
      'Success',
      'Work came back',
      'Accepted',
      'Sent back by a person',
      'Merged',
      'Cost',
      'Median',
    ]);
  });
});

describe('cellOf', () => {
  const accepted = countedColumnsOf(TYPICAL_COUNTED).find(
    (column) => column.label === 'Accepted',
  );
  const tallyWith = (count: number) =>
    partial<StationTally>({
      resolutions: {
        accepted: count,
        sentBack: 0,
        movedOn: 0,
        failed: 0,
        other: 0,
      },
    });

  it('shows no count of accepted runs before the end of the line, where none are', () => {
    expect(accepted && cellOf(accepted, tallyWith(0), false)).toBe('–');
  });

  it('counts accepted runs at the end of the line, and anywhere a person accepted one', () => {
    expect(accepted && cellOf(accepted, tallyWith(0), true)).toBe('0');
    expect(accepted && cellOf(accepted, tallyWith(2), false)).toBe('2');
  });
});

describe('configFingerprint', () => {
  const group = (
    fingerprint: string | null,
    firstDay: string | null,
    pullRequest: string | null = null,
  ) =>
    partial<FingerprintGroup>({
      fingerprint,
      firstDay,
      pullRequest: nonEmpty(pullRequest) ? { url: pullRequest } : null,
    });

  it('names the newest config, when it started and the pull request that brought it', () => {
    expect(
      configFingerprint([
        group(
          'a'.repeat(64),
          '2026-10-03',
          'https://github.com/acme/config/pull/42',
        ),
        group('b'.repeat(64), '2026-09-20'),
        group(null, null),
      ]),
    ).toEqual({
      fingerprint: 'aaaaaaaa',
      since: '2026-10-03',
      pullRequest: 'https://github.com/acme/config/pull/42',
    });
  });

  it('names no pull request where none brought the config', () => {
    expect(
      configFingerprint([group('a'.repeat(64), '2026-10-03')])?.pullRequest,
    ).toBeNull();
  });

  it('has no fingerprint before any run carried a config', () => {
    expect(configFingerprint([group(null, null)])).toBeNull();
  });
});

describe('outcomePartsOf', () => {
  it('shows each resolution the server counted, with its share, in a fixed order', () => {
    expect(
      outcomePartsOf({
        resolutions: {
          accepted: 2,
          sentBack: 1,
          movedOn: 3,
          failed: 1,
          other: 1,
        },
        resolutionShares: {
          accepted: 0.25,
          sentBack: 0.125,
          movedOn: 0.375,
          failed: 0.125,
          other: 0.125,
        },
      }).map((part) => [part.label, part.tone, part.count, part.share]),
    ).toEqual([
      ['Accepted', 'done', 2, 0.25],
      ['Moved on', 'movedOn', 3, 0.375],
      ['Sent back by a person', 'sentBack', 1, 0.125],
      ['Failed', 'failed', 1, 0.125],
      ['Other', 'quiet', 1, 0.125],
    ]);
  });
});

describe('outcomeTone', () => {
  it('takes a run’s tone from its resolution, not from how it ended', () => {
    const run = (
      resolution: StationRunOutcome['resolution'],
      ending: StationRunOutcome['ending'],
    ) => partial<StationRunOutcome>({ resolution, ending });

    expect(outcomeTone(run('accepted', 'failed'))).toBe('done');
    expect(outcomeTone(run('moved-on', 'completed'))).toBe('movedOn');
    expect(outcomeTone(run('other', 'exhausted'))).toBe('quiet');
    expect(outcomeTone(run('failed', 'failed'))).toBe('failed');
    expect(outcomeTone(run('sent-back', 'completed'))).toBe('sentBack');
  });

  it('labels a run by its resolution, and by how it ended when the resolution is other', () => {
    const run = (
      resolution: StationRunOutcome['resolution'],
      ending: StationRunOutcome['ending'],
    ) => partial<StationRunOutcome>({ resolution, ending });

    expect(resolutionLabel(run('accepted', 'failed'))).toBe('Accepted');
    expect(resolutionLabel(run('moved-on', 'completed'))).toBe('Moved on');
    expect(resolutionLabel(run('other', 'stopped'))).toBe('Stopped');
  });
});
