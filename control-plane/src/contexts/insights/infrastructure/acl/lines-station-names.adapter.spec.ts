import { LinesStationNames } from '@insights/infrastructure/acl/lines-station-names.adapter';
import type {
  LineView,
  StationView,
} from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const names = new LinesStationNames(
  partial<LinesPort>({
    findByStation: async (stationId: StationId) =>
      stationId.value === 'station_1'
        ? partial<LineView>({
            stations: [
              partial<StationView>({ id: 'station_0', name: 'Plan' }),
              partial<StationView>({ id: 'station_1', name: 'Build' }),
            ],
          })
        : null,
  }),
);

describe('LinesStationNames', () => {
  it('names a station by its line', async () => {
    const there = StationId.of('station_1');

    expect(await names.nameOf(there)).toBe('Build');
    expect(await names.isDeleted(there)).toBe(false);
  });

  it('says a station is deleted when no line has it', async () => {
    const gone = StationId.of('station_2');

    expect(await names.nameOf(gone)).toBeNull();
    expect(await names.isDeleted(gone)).toBe(true);
  });
});
