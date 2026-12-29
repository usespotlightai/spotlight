import type {
  AdvisedOutcome,
  ConfigChangeNoticesPort,
  WorseConfigChangeNotice,
} from '@insights/application/ports/config-change-notices.port';
import { AdviseWorseConfigChanges } from '@insights/application/services/advise-worse-config-changes.service';
import {
  ConfigChangeOutcomeLocksInMemory,
  ConfigChangeOutcomesInMemory,
} from '@insights/config-change-outcomes.fake-spec';
import { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import { ConfigChangeOutcomeOpened } from '@insights/domain/events/config-change-outcome-opened.event';
import type { MeasureOutcome } from '@insights/domain/services/change-outcome-verdicts';
import { CHANGE_MEASURES } from '@insights/domain/value-objects/change-measure';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const STATION = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
};

const WORSE: readonly MeasureOutcome[] = CHANGE_MEASURES.map((measure) => ({
  measure,
  before: 0.1,
  after: 0.6,
  difference: { estimate: 0.5, low: 0.2, high: 0.8 },
  verdict:
    measure === 'sent-back-or-held-rate' ? 'worse' : 'no-clear-difference',
  uncompared: null,
  currency: measure === 'cost-per-successful-run' ? 'USD' : null,
  runsBefore: 30,
  runsAfter: 10,
  likeWithLike: true,
}));

const outcomeAt = (
  id: string,
  day: number,
  closing: 'worse' | 'collecting',
): ConfigChangeOutcome =>
  ConfigChangeOutcome.rehydrate({
    id: ConfigChangeOutcomeId.of(id),
    station: STATION,
    change: {
      before: ConfigFingerprint.of(String(day).repeat(64).slice(0, 64)),
      after: ConfigFingerprint.of(
        String(day + 1)
          .repeat(64)
          .slice(0, 64),
      ),
      firstRunId: RunId.of(`run_${id}`),
      tookEffectAt: new Date(Date.UTC(2026, 10, day, 12)),
    },
    link: { pullRequest: null, commit: null, lookups: 0, job: null },
    collected: closing === 'worse' ? 10 : 3,
    stage:
      closing === 'worse'
        ? {
            kind: 'closed',
            at: new Date(Date.UTC(2026, 10, day + 1, 12)),
            baseline: 'previous-config',
            measures: WORSE,
          }
        : { kind: 'collecting', remeasureAt: null },
    version: 1,
  });

const concludedOf = (outcome: ConfigChangeOutcome, worse = true) =>
  new ConfigChangeOutcomeConcluded(
    outcome.id,
    STATION.workspaceId,
    STATION.teamId,
    STATION.stationId,
    worse,
  );

const openedOf = (outcome: ConfigChangeOutcome) =>
  new ConfigChangeOutcomeOpened(
    outcome.id,
    STATION.workspaceId,
    STATION.teamId,
    STATION.stationId,
  );

const advising = (
  station: { readonly deleted: boolean } = { deleted: false },
) => {
  const outcomes = new ConfigChangeOutcomesInMemory();
  const advised: WorseConfigChangeNotice[] = [];
  const resolved: AdvisedOutcome[] = [];
  const notices: ConfigChangeNoticesPort = {
    adviseWorse: async (notice) => void advised.push(notice),
    resolveWorse: async (outcome) => void resolved.push(outcome),
  };
  const advise = new AdviseWorseConfigChanges(
    outcomes,
    {
      isDeleted: async () => station.deleted,
      nameOf: async () => (station.deleted ? null : 'Build'),
    },
    notices,
    new ConfigChangeOutcomeLocksInMemory(),
  );
  const stored = (outcome: ConfigChangeOutcome) =>
    outcomes.stored.set(outcome.id.value, outcome);

  return { advise, advised, resolved, stored };
};

describe('advice about a worse config change', () => {
  it('advises the team when the latest config of a station concluded worse', async () => {
    const { advise, advised, stored } = advising();
    const worse = outcomeAt('outcome_1', 2, 'worse');
    stored(worse);

    await advise.concluded(concludedOf(worse));

    expect(advised.map((each) => each.outcomeId)).toEqual([worse.id]);
  });

  it('gives no advice about a station that is deleted meanwhile', async () => {
    const { advise, advised, resolved, stored } = advising({ deleted: true });
    const worse = outcomeAt('outcome_1', 2, 'worse');
    stored(worse);

    await advise.concluded(concludedOf(worse));

    expect(advised).toEqual([]);
    expect(resolved).toEqual([]);
  });

  it('resolves the advice about the previous config once the next config change opens its outcome at the station', async () => {
    const { advise, resolved, stored } = advising();
    const worse = outcomeAt('outcome_1', 2, 'worse');
    const next = outcomeAt('outcome_2', 5, 'collecting');
    stored(worse);
    stored(next);

    await advise.opened(openedOf(next));

    expect(resolved).toEqual([{ outcomeId: worse.id, teamId: STATION.teamId }]);
  });

  it('gives no advice about a config that a newer config change already superseded', async () => {
    const { advise, advised, stored } = advising();
    const worse = outcomeAt('outcome_1', 2, 'worse');
    stored(worse);
    stored(outcomeAt('outcome_2', 5, 'collecting'));

    await advise.concluded(concludedOf(worse));

    expect(advised).toEqual([]);
  });

  it('resolves its advice when an outcome measured again concludes no longer worse (R11-P3-24)', async () => {
    const { advise, advised, resolved, stored } = advising();
    const measuredAgain = outcomeAt('outcome_1', 2, 'collecting');
    stored(measuredAgain);

    await advise.concluded(concludedOf(measuredAgain, false));

    expect(advised).toEqual([]);
    expect(resolved).toEqual([
      { outcomeId: measuredAgain.id, teamId: STATION.teamId },
    ]);
  });

  it('resolves nothing when the first outcome of a station opens', async () => {
    const { advise, resolved, stored } = advising();
    const first = outcomeAt('outcome_1', 2, 'collecting');
    stored(first);

    await advise.opened(openedOf(first));

    expect(resolved).toEqual([]);
  });
});
