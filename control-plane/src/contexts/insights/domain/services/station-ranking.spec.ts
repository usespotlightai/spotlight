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

describe('the cost of a station’s runs', () => {
  const costing = (amount: number, runs: number, unpriced: number) => ({
    ...NO_RUNS,
    runs,
    unpriced,
    cost: { amount, currency: 'USD' },
  });
  const rankedOn = (
    current: ReturnType<typeof costing>,
    previous: ReturnType<typeof costing>,
  ) =>
    stationsWorthImprovingFrom(
      {
        team: { current: NO_RUNS, previous: NO_RUNS, byDay: new Map() },
        stations: [
          {
            lineId: 'line_1',
            stationId: 'station_1',
            current,
            previous,
            byDay: new Map(),
            runFailures: [],
          },
        ],
        failing: [],
      },
      [],
    );

  it('did not rise when only more of its runs have a price', () => {
    expect(rankedOn(costing(40, 10, 0), costing(20, 10, 5))).toEqual([]);
  });

  it('is told only once three of its runs have a price', () => {
    const before = costing(10, 10, 0);

    expect(rankedOn(costing(8, 10, 8), before)).toEqual([]);
    expect(rankedOn(costing(12, 10, 7), before)[0]?.signals).toMatchObject([
      { signal: 'cost', now: 4, before: 1, rose: true },
    ]);
  });
});

describe('a share exactly at the line', () => {
  it('flags a station 5 points worse than before, whatever its share rounds to', () => {
    const sentBack = (count: number) => ({
      ...NO_RUNS,
      runs: 100,
      resolutions: { ...NO_RUNS.resolutions, sentBack: count },
    });
    const [station] = stationsWorthImprovingFrom(
      {
        team: {
          current: sentBack(6),
          previous: sentBack(1),
          byDay: new Map(),
        },
        stations: [
          {
            lineId: 'line_1',
            stationId: 'station_1',
            current: sentBack(6),
            previous: sentBack(1),
            byDay: new Map(),
            runFailures: [],
          },
        ],
        failing: [],
      },
      [],
    );

    expect(station.signals).toMatchObject([
      { signal: 'sent-back', rose: true, trails: false },
    ]);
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
