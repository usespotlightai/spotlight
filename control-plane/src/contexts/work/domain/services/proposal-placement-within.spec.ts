import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { NowhereToProposeError } from '@work/domain/exceptions/nowhere-to-propose.error';
import {
  proposalPlacementWithin,
  restPlacementOn,
} from '@work/domain/services/proposal-placement-within';
import {
  deliveryLineOf,
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { describe, expect, it } from 'vitest';

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      color: '#a3a8b0',
      kind: 'backlog',
    }),
    stationOf({
      id: StationId.of('station_2'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 1,
      color: '#a3a8b0',
      kind: 'completed',
    }),
  ],
});

describe('proposalPlacementWithin', () => {
  it('places a proposal at a station of one of the lines, by their keys', () => {
    const placed = proposalPlacementWithin([LINE], {
      line: ' delivery ',
      station: 'backlog',
    });

    expect(placed.lineId.value).toBe('line_1');
    expect(placed.stationId.value).toBe('station_1');
  });

  it('names the lines there are when it is given none of them', () => {
    expect(() =>
      proposalPlacementWithin([LINE], { line: 'nowhere', station: 'backlog' }),
    ).toThrow(NowhereToProposeError);
    expect(() =>
      proposalPlacementWithin([LINE], { line: 'nowhere', station: 'backlog' }),
    ).toThrow(/the lines are: delivery/);
  });

  it('names the stations a line has when it is given none of them', () => {
    expect(() =>
      proposalPlacementWithin([LINE], { line: 'delivery', station: 'review' }),
    ).toThrow(/its stations are: backlog, completed/);
  });

  it('names the stations there are when given a station no key could name', () => {
    expect(() =>
      proposalPlacementWithin([LINE], {
        line: 'delivery',
        station: 'Back Log!',
      }),
    ).toThrow(/its stations are: backlog, completed/);
  });
});

describe('restPlacementOn (R8-11)', () => {
  it('starts the rest at the first agent station, not at Code Review, where the pull request opens', () => {
    let next = 0;
    const delivery = deliveryLineOf({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      harness: HarnessId.of('claude-code'),
      newId: () => `id_${(next += 1)}`,
    });
    const placed = restPlacementOn(delivery);

    expect(placed.lineId).toEqual(delivery.id);
    expect(placed.stationId).toEqual(delivery.entry?.id);
    expect(delivery.entry?.name.value).toBe('Triage');
  });

  it('refuses a line where no agent works', () => {
    expect(() => restPlacementOn(LINE)).toThrow(NowhereToProposeError);
  });
});
