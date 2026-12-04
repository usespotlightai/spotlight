import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { StationPlacements } from '@work/application/services/station-placements.service';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { describe, expect, it } from 'vitest';

const PLACEMENT = RunnerPlacement.of(['gpu']);

const placements = (line: LineMap | null) =>
  new StationPlacements(partial<LineMapsPort>({ find: async () => line }));

const lineWith = (stationId: string) =>
  partial<LineMap>({
    stationAt: (id) =>
      id.value === stationId
        ? partial<ReturnType<LineMap['stationAt']>>({})
        : null,
    placementOf: () => PLACEMENT,
  });

describe('StationPlacements', () => {
  it('places a station where its line places it', async () => {
    expect(
      await placements(lineWith('station_1')).placementOf(
        LineId.of('line_1'),
        StationId.of('station_1'),
      ),
    ).toBe(PLACEMENT);
  });

  it('places no station its line does not have, and none on a line that is gone', async () => {
    expect(
      await placements(lineWith('station_1')).placementOf(
        LineId.of('line_1'),
        StationId.of('station_2'),
      ),
    ).toBeNull();
    expect(
      await placements(null).placementOf(
        LineId.of('line_1'),
        StationId.of('station_1'),
      ),
    ).toBeNull();
  });
});
