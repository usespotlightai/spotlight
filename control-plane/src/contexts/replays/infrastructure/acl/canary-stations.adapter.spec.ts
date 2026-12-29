import type { LinesPort } from '@lines/application/ports/lines.port';
import type {
  StationVariantOpened,
  StationVariantsPort,
} from '@lines/application/ports/station-variants.port';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { LinesCanaryStations } from '@replays/infrastructure/acl/canary-stations.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const opening = (answer: StationVariantOpened) =>
  new LinesCanaryStations(
    partial<LinesPort>({}),
    partial<StationVariantsPort>({ open: async () => answer }),
  ).open({
    canaryId: CanaryId.of('canary_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_1'),
    block: {},
    share: 0.3,
    endsAt: new Date('2026-12-17T18:00:00.000Z'),
  });

describe('LinesCanaryStations', () => {
  it('tells a station that already runs a variant from one that refuses this one', async () => {
    expect(await opening({ outcome: 'opened' })).toEqual({ outcome: 'opened' });
    expect(
      await opening({
        outcome: 'refused',
        reason: 'station-has-variant',
        problems: [],
      }),
    ).toEqual({ outcome: 'taken' });
    expect(
      await opening({ outcome: 'refused', reason: 'canary-off', problems: [] }),
    ).toEqual({ outcome: 'refused', reason: 'canary-off' });
  });
});
