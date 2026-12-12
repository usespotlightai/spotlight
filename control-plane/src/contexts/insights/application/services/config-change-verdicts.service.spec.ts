import { ConfigChangeVerdicts } from '@insights/application/services/config-change-verdicts.service';
import type {
  ConfigChangeOutcome,
  OutcomeStage,
} from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import type { MeasureOutcome } from '@insights/domain/services/change-outcome-verdicts';
import type { ChangeMeasure } from '@insights/domain/value-objects/change-measure';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-01T10:00:00.000Z');
const ASK = {
  workspaceId: 'ws_1',
  stationId: 'station_build',
  pullRequest: 'https://github.com/acme/config/pull/7',
};

const measure = (
  name: ChangeMeasure,
  verdict: MeasureOutcome['verdict'],
  runsBefore = 30,
): MeasureOutcome =>
  partial<MeasureOutcome>({
    measure: name,
    verdict,
    runsBefore,
    runsAfter: 10,
  });

const outcomeAt = (stationId: string, stage: OutcomeStage) =>
  partial<ConfigChangeOutcome>({
    station: partial<ConfigChangeOutcome['station']>({
      stationId: StationId.of(stationId),
    }),
    stage,
  });

const verdictOf = (outcomes: readonly ConfigChangeOutcome[]) =>
  new ConfigChangeVerdicts(
    partial<ConfigChangeOutcomeRepository>({ linkedTo: async () => outcomes }),
  ).ofPullRequest(ASK);

describe('Insights’ verdict on a merged config pull request at a station (R11-P3-35)', () => {
  it('is unknown until an outcome at the station is linked to it', async () => {
    expect(
      await verdictOf([
        outcomeAt('station_other', { kind: 'collecting', remeasureAt: null }),
      ]),
    ).toEqual({ state: 'unknown' });
  });

  it('is measuring while the outcome collects its runs, and superseded once another change replaced it', async () => {
    expect(
      await verdictOf([
        outcomeAt('station_build', { kind: 'collecting', remeasureAt: null }),
      ]),
    ).toEqual({ state: 'measuring' });
    expect(
      await verdictOf([
        outcomeAt('station_build', {
          kind: 'superseded',
          at: AT,
          baseline: 'previous-config',
          measures: [],
        }),
      ]),
    ).toEqual({ state: 'superseded' });
  });

  it('names each measure the closed outcome found worse, and none when it was no worse', async () => {
    const closed = (measures: readonly MeasureOutcome[]) =>
      verdictOf([
        outcomeAt('station_build', {
          kind: 'closed',
          at: AT,
          baseline: 'previous-config',
          measures,
        }),
      ]);

    expect(
      await closed([
        measure('follow-ups-per-run', 'no-clear-difference'),
        measure('sent-back-or-held-rate', 'worse'),
        measure('cost-per-successful-run', null),
      ]),
    ).toEqual({
      state: 'measured',
      worseOn: ['sent-back-or-held-rate'],
      runsBefore: 30,
      runsAfter: 10,
    });
    expect(
      await closed([measure('follow-ups-per-run', 'better')]),
    ).toMatchObject({ state: 'measured', worseOn: [] });
  });

  it('counts the runs of the measures it names: the worse ones, else the compared ones', async () => {
    const closed = (measures: readonly MeasureOutcome[]) =>
      verdictOf([
        outcomeAt('station_build', {
          kind: 'closed',
          at: AT,
          baseline: 'previous-config',
          measures,
        }),
      ]);

    expect(
      await closed([
        measure('follow-ups-per-run', 'no-clear-difference', 30),
        measure('cost-per-successful-run', 'worse', 12),
      ]),
    ).toMatchObject({ runsBefore: 12, runsAfter: 10 });
    expect(
      await closed([
        measure('follow-ups-per-run', 'no-clear-difference', 30),
        measure('cost-per-successful-run', null, 0),
      ]),
    ).toMatchObject({ worseOn: [], runsBefore: 30 });
  });

  it('is uncompared when the closed outcome could compare no measure', async () => {
    expect(
      await verdictOf([
        outcomeAt('station_build', {
          kind: 'closed',
          at: AT,
          baseline: 'previous-config',
          measures: [measure('follow-ups-per-run', null, 0)],
        }),
      ]),
    ).toEqual({ state: 'uncompared' });
  });
});
