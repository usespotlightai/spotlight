import { describe, expect, it } from 'vitest';

import {
  type ChangeMeasureOutcome,
  comparedWithNote,
  type ConfigChangeOutcome,
  type ConfigChangeOutcomes,
  formatMeasureValue,
  measureNote,
  notComparedNote,
  outcomeOfChange,
  shownVerdictOf,
  verdictLabel,
  windowLabel,
} from '@/lib/config-change-outcomes';

const measure = (
  shape: Partial<ChangeMeasureOutcome> & Pick<ChangeMeasureOutcome, 'measure'>,
): ChangeMeasureOutcome => ({
  before: 0.2,
  after: 0.6,
  difference: { estimate: 0.4, low: 0.1, high: 0.7 },
  verdict: 'worse',
  uncompared: null,
  currency: null,
  runsBefore: 30,
  runsAfter: 10,
  likeWithLike: true,
  ...shape,
});

const outcome: ConfigChangeOutcome = {
  id: 'outcome-1',
  lineId: 'line-1',
  stationId: 'station-1',
  runId: 'run-1',
  tookEffectAt: '2026-11-10T12:00:00.000Z',
  pullRequest: null,
  window: 'collecting',
  collected: 4,
  windowRuns: 10,
  closedAt: null,
  baseline: null,
  measures: [],
};

describe('config change outcomes', () => {
  it('finds the outcome of a change by its station and first run', () => {
    const outcomes: ConfigChangeOutcomes = {
      period: {
        name: '30d',
        from: '2026-10-30T00:00:00.000Z',
        to: '2026-11-29T00:00:00.000Z',
        previousFrom: '2026-09-30T00:00:00.000Z',
        previousTo: '2026-10-30T00:00:00.000Z',
        days: [],
      },
      outcomes: [outcome],
    };

    expect(
      outcomeOfChange(outcomes, { stationId: 'station-1', runId: 'run-1' }),
    ).toBe(outcome);
    expect(
      outcomeOfChange(outcomes, { stationId: 'station-1', runId: 'run-2' }),
    ).toBeNull();
  });

  it('says how many runs of the window it has', () => {
    expect(windowLabel(outcome)).toBe('4 of 10 runs');
  });

  it('names each verdict', () => {
    expect(verdictLabel('no-clear-difference')).toBe('No clear difference');
  });

  it('says a measure with no verdict was not compared, and one with no clear difference was', () => {
    expect(
      shownVerdictOf(
        measure({
          measure: 'cost-per-successful-run',
          difference: null,
          verdict: null,
        }),
      ),
    ).toEqual({ verdict: 'not-compared', label: 'Not compared' });
    expect(
      shownVerdictOf(
        measure({
          measure: 'follow-ups-per-run',
          difference: { estimate: 0.1, low: -0.2, high: 0.4 },
          verdict: 'no-clear-difference',
        }),
      ),
    ).toEqual({ verdict: 'no-clear-difference', label: 'No clear difference' });
  });

  it('formats each measure in its own unit', () => {
    expect(
      formatMeasureValue(measure({ measure: 'follow-ups-per-run' }), 1.25),
    ).toBe('1.25');
    expect(
      formatMeasureValue(measure({ measure: 'sent-back-or-held-rate' }), 0.6),
    ).toBe('60%');
    expect(
      formatMeasureValue(
        measure({ measure: 'cost-per-successful-run', currency: 'USD' }),
        1.5,
      ),
    ).toBe('$1.50');
    expect(
      formatMeasureValue(measure({ measure: 'asked-a-person-rate' }), 0.9375),
    ).toBe('94%');
    expect(
      formatMeasureValue(measure({ measure: 'run-time' }), 264_400.4),
    ).toBe('4m 24s');
    expect(
      formatMeasureValue(measure({ measure: 'follow-ups-per-run' }), null),
    ).toBe('–');
  });

  it('gives the interval of a run time difference in times', () => {
    expect(
      measureNote(
        measure({
          measure: 'run-time',
          difference: { estimate: 244_000, low: -5_000, high: 250_000 },
        }),
        10,
      ),
    ).toBe(
      'Difference: -5s to +4m 10s, 95% interval. 30 runs before the change and 10 after. Runs are compared by size.',
    );
  });

  it('gives the interval and the runs compared, or why it compared nothing', () => {
    expect(
      measureNote(measure({ measure: 'sent-back-or-held-rate' }), 10),
    ).toBe(
      'Difference: +10% to +70%, 95% interval. 30 runs before the change and 10 after. Runs are compared by size.',
    );
    expect(
      measureNote(
        measure({
          measure: 'follow-ups-per-run',
          difference: null,
          verdict: null,
          uncompared: 'few-runs-before',
          runsBefore: 6,
          likeWithLike: false,
        }),
        10,
      ),
    ).toBe(
      'Not compared. Only 6 runs qualified before the change. A comparison requires 10. A run counts if it passed work on, someone accepted it, sent it back or put it on hold, or its pull request merged.',
    );
    expect(
      measureNote(
        measure({
          measure: 'cost-per-successful-run',
          difference: null,
          verdict: null,
          uncompared: 'mixed-currencies',
        }),
        10,
      ),
    ).toBe('Not compared. The costs are in different currencies.');
    expect(
      measureNote(
        measure({
          measure: 'cost-per-successful-run',
          difference: null,
          verdict: null,
          uncompared: 'few-runs-before',
          runsBefore: 7,
          likeWithLike: false,
        }),
        10,
      ),
    ).toBe(
      'Not compared. Only 7 runs qualified before the change. A comparison requires 10. A run counts if it passed work on, someone accepted it, sent it back or put it on hold, or its pull request merged. Cost comparisons also require a known price.',
    );
  });

  it('says why a whole outcome was not compared, and otherwise what it was compared with', () => {
    const closed: ConfigChangeOutcome = {
      ...outcome,
      window: 'closed',
      collected: 10,
      baseline: 'previous-config',
      measures: [measure({ measure: 'follow-ups-per-run' })],
    };
    const uncompared = measure({
      measure: 'follow-ups-per-run',
      difference: null,
      verdict: null,
      uncompared: 'few-runs-before',
      runsBefore: 8,
    });

    expect(notComparedNote(closed)).toBeNull();
    expect(comparedWithNote(closed)).toBe(
      'Compared with 30 runs using the previous configuration. A run counts if it passed work on, someone accepted it, sent it back or put it on hold, or its pull request merged. Earlier runs count only if they match the size of runs after the change.',
    );
    expect(notComparedNote({ ...closed, measures: [uncompared] })).toBe(
      'Spotlight couldn’t compare this change. Only 8 runs qualified before the change. A comparison requires 10. A run counts if it passed work on, someone accepted it, sent it back or put it on hold, or its pull request merged. Earlier runs count only if they match the size of runs after the change.',
    );
    expect(comparedWithNote({ ...closed, baseline: 'restored-config' })).toBe(
      'This change restored a previous configuration. Too few runs qualified on the configuration it replaced, so Spotlight used 30 earlier runs with the restored configuration as the baseline. “No clear difference” means performance is consistent with that baseline. A run counts if it passed work on, someone accepted it, sent it back or put it on hold, or its pull request merged. Earlier runs count only if they match the size of runs after the change.',
    );
  });
});
