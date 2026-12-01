import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { filingStationOf } from '@maintenance/domain/services/filing-station';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const BUILD = { id: StationId.of('station_build'), name: 'Implementation' };

const SPEC = { id: StationId.of('station_spec'), name: 'Spec' };

describe('the station a maintenance task is filed at', () => {
  it('is the maintenance station of the line when nobody chose one', () => {
    expect(
      filingStationOf({ station: BUILD, stations: [SPEC, BUILD] }, null),
    ).toBe(BUILD);
  });

  it('is the work station a person chose on the line', () => {
    expect(
      filingStationOf({ station: BUILD, stations: [SPEC, BUILD] }, SPEC.id),
    ).toBe(SPEC);
    expect(
      filingStationOf({ station: null, stations: [SPEC, BUILD] }, SPEC.id),
    ).toBe(SPEC);
  });

  it('is never a station off the line, nor missing', () => {
    expect(() =>
      filingStationOf(
        { station: BUILD, stations: [BUILD] },
        StationId.of('station_review'),
      ),
    ).toThrow(PatternNotRoutableError);
    expect(() =>
      filingStationOf({ station: null, stations: [BUILD] }, null),
    ).toThrow(PatternNotRoutableError);
  });
});
