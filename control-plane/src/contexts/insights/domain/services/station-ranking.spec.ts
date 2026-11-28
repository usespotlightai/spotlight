import { NO_RUNS } from '@insights/domain/services/run-tally';
import {
  leftOutRunsFrom,
  stationsWorthImprovingFrom,
} from '@insights/domain/services/station-ranking';
import { describe, expect, it } from 'vitest';

describe('stationsWorthImprovingFrom', () => {
  it('counts a station’s timed-out runs as run failures, and says how many timed out', () => {
    const timingOut = { ...NO_RUNS, runs: 4, failed: 2, timedOut: 2 };
    const steady = { ...NO_RUNS, runs: 10 };

    const [station] = stationsWorthImprovingFrom(
      {
        team: { current: steady, previous: steady, byDay: new Map() },
        stations: [
          {
            lineId: 'line_1',
            stationId: 'station_1',
            current: timingOut,
            previous: { ...NO_RUNS, runs: 4 },
            byDay: new Map(),
            runFailures: [],
          },
        ],
        failing: [],
      },
      [],
    );

    expect(station).toMatchObject({ stationId: 'station_1', timedOut: 2 });
    expect(station.signals.map((each) => each.signal)).toContain(
      'run-failures',
    );
  });
});

describe('leftOutRunsFrom', () => {
  it('names the runs no station counts, the most first, then in the order of their causes', () => {
    expect(
      leftOutRunsFrom([
        { cause: 'cancelled', runs: 1 },
        { cause: 'infrastructure', runs: 1 },
        { cause: 'refused', runs: 3 },
        { cause: 'setup', runs: 0 },
      ]),
    ).toEqual([
      { cause: 'refused', runs: 3 },
      { cause: 'infrastructure', runs: 1 },
      { cause: 'cancelled', runs: 1 },
    ]);
  });
});
