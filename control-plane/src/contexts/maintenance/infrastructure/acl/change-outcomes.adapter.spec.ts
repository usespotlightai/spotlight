import type {
  ConfigChangeVerdictDto,
  ConfigChangeVerdictsPort,
} from '@insights/application/ports/config-change-verdicts.port';
import { ChangeOutcomes } from '@maintenance/infrastructure/acl/change-outcomes.adapter';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const URL = 'https://github.com/acme/config/pull/7';

const outcomeOf = async (verdict: ConfigChangeVerdictDto) => {
  const asked: unknown[] = [];
  const verdicts: ConfigChangeVerdictsPort = {
    ofPullRequest: async (ask) => {
      asked.push(ask);
      return verdict;
    },
  };
  const outcome = await new ChangeOutcomes(verdicts).atStation({
    workspaceId: WorkspaceId.of('ws_1'),
    stationId: StationId.of('station_build'),
    pullRequest: PullRequestUrl.of(URL),
  });

  return { outcome, asked };
};

describe('Insights’ outcome of a merged change, as maintenance reads it (R11-P3-35)', () => {
  it('asks Insights for the pull request at its station', async () => {
    expect((await outcomeOf({ state: 'unknown' })).asked).toEqual([
      { workspaceId: 'ws_1', stationId: 'station_build', pullRequest: URL },
    ]);
  });

  it('waits on an outcome Insights has not linked or still measures, and reads a superseded or uncompared one as ended without a comparison', async () => {
    expect((await outcomeOf({ state: 'unknown' })).outcome).toEqual({
      kind: 'measuring',
    });
    expect((await outcomeOf({ state: 'measuring' })).outcome).toEqual({
      kind: 'measuring',
    });
    expect((await outcomeOf({ state: 'superseded' })).outcome).toEqual({
      kind: 'uncompared',
    });
    expect((await outcomeOf({ state: 'uncompared' })).outcome).toEqual({
      kind: 'uncompared',
    });
  });

  it('keeps what Insights measured', async () => {
    expect(
      (
        await outcomeOf({
          state: 'measured',
          measures: [
            { measure: 'run-time', worse: true, runsBefore: 30, runsAfter: 10 },
          ],
        })
      ).outcome,
    ).toEqual({
      kind: 'measured',
      measures: [
        { measure: 'run-time', worse: true, runsBefore: 30, runsAfter: 10 },
      ],
    });
  });
});
