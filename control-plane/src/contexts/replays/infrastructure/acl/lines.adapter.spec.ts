import type {
  LineDefinition,
  LineDefinitionStation,
} from '@lines/application/contracts/line-definition.contract';
import type {
  LineView,
  SearchPolicyView,
  StationView,
} from '@lines/application/contracts/line-view.contract';
import type {
  LineRecord,
  LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import type { LinesPort } from '@lines/application/ports/lines.port';
import { Lines } from '@replays/infrastructure/acl/lines.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { StationPlacementsPort } from '@work/application/ports/station-placements.port';
import { describe, expect, it } from 'vitest';

const DAY = 24 * 60 * 60 * 1_000;

const SEARCH: SearchPolicyView = {
  enabled: true,
  monthlyCeiling: 50,
  canaryMonthlyCeiling: 40,
  currency: 'USD',
  ceiling: 10,
  ceilingSized: false,
  ceilingOnStation: false,
  period: '7d',
  periodMilliseconds: 7 * DAY,
  onAlert: true,
  cooldown: '3d',
  cooldownMilliseconds: 3 * DAY,
  agent: { harness: 'claude-code', model: null, effort: 'high' },
  iterations: 3,
  repeats: null,
  objective: 'cost',
  requestsPerDay: 5,
  catastropheMargin: 0.3,
  gateTasks: 6,
  gateWaitDays: 21,
  keep: ['model'],
};

const lineWith = (search: SearchPolicyView | null): LineView =>
  partial<LineView>({
    id: 'line_1',
    workspaceId: 'ws_1',
    teamId: 'team_1',
    key: 'delivery',
    name: 'Delivery',
    replayCheck: {
      maxRegressions: 0,
      ceiling: 10,
      ceilingSized: false,
      currency: 'USD',
      minGain: 0.05,
    },
    source: null,
    stations: [
      partial<StationView>({
        id: 'station_1',
        key: 'build',
        name: 'Build',
        kind: 'work',
        harness: 'claude-code',
        model: null,
        effort: null,
        search,
      }),
    ],
  });

const settings = (search: SearchPolicyView | null) =>
  new Lines(
    partial<LinesPort>({ find: async () => lineWith(search) }),
    partial<LineResourcesPort>({
      withId: async () =>
        partial<LineRecord>({
          definition: partial<LineDefinition>({
            stations: [
              partial<LineDefinitionStation>({
                key: 'build',
                name: 'Build',
                kind: 'work',
              }),
            ],
          }),
        }),
    }),
    partial<StationPlacementsPort>({}),
  ).stationSettings(LineId.of('line_1'), StationId.of('station_1'));

describe('Lines.stationSettings', () => {
  it('reads the station’s search policy from its line', async () => {
    const read = await settings(SEARCH);

    expect(read?.search).toMatchObject({
      enabled: true,
      periodMilliseconds: 7 * DAY,
      onAlert: true,
      cooldownMilliseconds: 3 * DAY,
      agent: { harness: 'claude-code', model: null, effort: 'high' },
      iterations: 3,
      repeats: null,
      objective: 'cost',
      requestsPerDay: 5,
      catastropheMargin: 0.3,
      gateTasks: 6,
      gateWaitDays: 21,
      keep: ['model'],
    });
    expect(read?.search?.ceiling.amount).toBe(10);
    expect(read?.search?.monthlyCeiling?.amount).toBe(50);
    expect(read?.search?.ceiling.currency).toBe('USD');
    expect(read?.agent?.harness).toBe('claude-code');
  });

  it('reads the line’s replay_check, which the line gives even when left out', async () => {
    const threshold = (await settings(SEARCH))?.threshold;

    expect(threshold?.ceiling.amount).toBe(10);
    expect(threshold?.minGain).toBe(0.05);
  });

  it('has no search policy when the line sets none', async () => {
    expect((await settings(null))?.search).toBeNull();
  });
});

describe('Lines.searchedStation', () => {
  const PLACEMENT = RunnerPlacement.of(['gpu']);

  const searched = (found: LineView | null, asked: string[] = []) =>
    new Lines(
      partial<LinesPort>({ find: async () => found }),
      partial<LineResourcesPort>({}),
      partial<StationPlacementsPort>({
        placementOf: async (_lineId, stationId) => {
          asked.push(stationId.value);

          return PLACEMENT;
        },
      }),
    );

  it('places a searched station where Work places the station', async () => {
    const station = await searched(lineWith(SEARCH)).searchedStation(
      LineId.of('line_1'),
      StationId.of('station_1'),
    );

    expect(station).toMatchObject({ runsAnAgent: true, placement: PLACEMENT });
  });

  it('finds no searched station on a line that is gone, or one the line does not have, and asks for no placement', async () => {
    const asked: string[] = [];

    expect(
      await searched(null, asked).searchedStation(
        LineId.of('line_1'),
        StationId.of('station_1'),
      ),
    ).toBeNull();
    expect(
      await searched(lineWith(SEARCH), asked).searchedStation(
        LineId.of('line_1'),
        StationId.of('station_2'),
      ),
    ).toBeNull();
    expect(asked).toEqual([]);
  });
});
