import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  NOW,
  STATION,
  LIVE_FINGERPRINT,
} from '@replays/domain/replays.fake-spec';
import {
  calibrationGateOf,
  calibrationStatusOf,
  stopsSearch,
} from '@replays/domain/services/calibration-status';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { describe, expect, it } from 'vitest';

const REFUSING = CalibrationStandard.of({});

const WARNING = CalibrationStandard.of({ refuses: false });

const MEASURING = ReplayId.of('replay_measuring');

interface SentBack {
  readonly tasks: number;
  readonly succeeded: number;
  readonly missedClaims?: readonly { claim: string; failed: number }[];
}

// Each task of a side is replayed twice; `succeeded` counts the accepted side's runs.
const measured = (
  succeeded: number,
  discordant: number,
  paired = 10,
  uncorrected = paired,
  sentBack: SentBack = { tasks: 0, succeeded: 0 },
) =>
  StationCalibration.measured({
    station: STATION,
    setId: ReplaySetId.of('set_1'),
    fingerprint: LIVE_FINGERPRINT,
    rubricVersion: null,
    replayId: ReplayId.of('replay_1'),
    figures: figuresOf({
      runs: uncorrected * 2,
      succeeded,
      pairedTasks: paired,
      uncorrectedTasks: uncorrected,
      discordantTasks: discordant,
      sentBackRuns: sentBack.tasks * 2,
      sentBackSucceeded: sentBack.succeeded,
      sentBackTasks: sentBack.tasks,
      missedClaims: sentBack.missedClaims ?? [],
    }),
    at: NOW,
  });

const statusOf = (
  current: StationCalibration | null,
  newest: StationCalibration | null = current,
  measuring: ReplayId | null = null,
) => calibrationStatusOf({ current, newest, measuring, standard: REFUSING });

describe('calibrationStatusOf', () => {
  it('reads missing, stale, too few, off live or tracking live', () => {
    expect(statusOf(null, null).kind).toBe('missing');
    expect(statusOf(null, measured(20, 0)).kind).toBe('stale');
    expect(statusOf(measured(9, 0, 9)).kind).toBe('too-few');
    expect(statusOf(measured(14, 2)).kind).toBe('tracks-live');
    expect(statusOf(measured(6, 2))).toMatchObject({
      kind: 'off-live',
      shortfalls: ['success'],
    });
  });

  it('reads too few, not off live, when too few first runs were decided to read either side on (DOP-56, DOP-61)', () => {
    expect(statusOf(measured(10, 1, 10, 6)).kind).toBe('too-few');
    expect(
      statusOf(measured(10, 1, 10, 6, { tasks: 3, succeeded: 0 })).kind,
    ).toBe('too-few');
    expect(statusOf(measured(10, 3, 10, 6))).toMatchObject({
      kind: 'off-live',
      shortfalls: ['discordance'],
    });
  });

  it('tracks live on the sent-back side alone at a station that sends most first runs back, when their replays fail (DOP-61)', () => {
    expect(
      statusOf(measured(5, 2, 30, 3, { tasks: 27, succeeded: 8 })).kind,
    ).toBe('tracks-live');
    expect(
      statusOf(measured(1, 2, 30, 3, { tasks: 27, succeeded: 8 })).kind,
    ).toBe('tracks-live');
  });

  it('decides on the accepted side alone when too few first runs were sent back (DOP-61)', () => {
    expect(
      statusOf(measured(14, 2, 10, 9, { tasks: 1, succeeded: 2 })).kind,
    ).toBe('tracks-live');
  });

  it('reads off live both ways: a judge stricter than the team fails accepted work, a looser one passes sent-back work (DOP-61)', () => {
    expect(
      statusOf(measured(8, 2, 10, 10, { tasks: 5, succeeded: 0 })),
    ).toMatchObject({ kind: 'off-live', shortfalls: ['success'] });
    expect(
      statusOf(measured(5, 2, 30, 3, { tasks: 27, succeeded: 30 })),
    ).toMatchObject({ kind: 'off-live', shortfalls: ['sent-back'] });
  });
});

describe('calibrationGateOf', () => {
  const OFF_LIVE = {
    kind: 'replay-off-live',
    shortfalls: ['success'],
    success: 0.3,
    discordance: 0.2,
    runs: 20,
    succeeded: 6,
    pairedTasks: 10,
    sentBackRuns: 0,
    sentBackSucceeded: 0,
    uncorrectedTasks: 10,
    sentBackTasks: 0,
    sidesRead: ['accepted'],
    missedClaims: [],
    minSuccess: 0.7,
    maxSentBackSuccess: 0.3,
    maxDiscordance: 0.2,
    minSideTasks: 5,
  };

  it('lets a search measure its own when there is no reading, and refuses one off live', () => {
    expect(calibrationGateOf(statusOf(null, null), REFUSING, 30)).toEqual({
      kind: 'go',
      warning: null,
    });
    expect(calibrationGateOf(statusOf(measured(14, 2)), REFUSING, 30)).toEqual({
      kind: 'go',
      warning: null,
    });
    expect(calibrationGateOf(statusOf(measured(6, 2)), REFUSING, 30)).toEqual({
      kind: 'refused',
      warning: OFF_LIVE,
    });
  });

  it('refuses once a replay paired too few tasks, or the set has too few, instead of seeding again', () => {
    expect(
      calibrationGateOf(statusOf(measured(9, 0, 6)), REFUSING, 30),
    ).toEqual({
      kind: 'refused',
      warning: {
        kind: 'replay-uncalibrated',
        pairedTasks: 6,
        minTasks: 10,
        minSideTasks: 5,
        tasks: 30,
        uncorrectedTasks: 30,
        sentBackTasks: 0,
        measured: true,
      },
    });
    expect(calibrationGateOf(statusOf(null, null), REFUSING, 8)).toMatchObject({
      kind: 'refused',
      warning: { kind: 'replay-uncalibrated', tasks: 8, measured: false },
    });
  });

  it('refuses to seed a set whose first runs leave neither side enough tasks (DOP-56, DOP-61)', () => {
    const sides = (uncorrectedTasks: number, sentBackTasks: number) => ({
      uncorrectedTasks,
      sentBackTasks,
    });

    expect(
      calibrationGateOf(statusOf(null, null), REFUSING, 30, false, sides(7, 2)),
    ).toEqual({
      kind: 'refused',
      warning: {
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        minSideTasks: 5,
        tasks: 30,
        uncorrectedTasks: 7,
        sentBackTasks: 2,
        measured: false,
      },
    });
    expect(
      calibrationGateOf(
        statusOf(measured(5, 0, 6)),
        REFUSING,
        30,
        true,
        sides(4, 4),
      ).kind,
    ).toBe('refused');
    expect(
      calibrationGateOf(
        statusOf(measured(14, 2)),
        REFUSING,
        30,
        false,
        sides(7, 0),
      ),
    ).toEqual({ kind: 'go', warning: null });
    expect(
      calibrationGateOf(
        statusOf(null, null),
        REFUSING,
        30,
        false,
        sides(3, 27),
      ),
    ).toEqual({ kind: 'go', warning: null });
  });

  it('lets the seed measure a reading of too few tasks again once the set it read changed and has enough tasks', () => {
    const tooFew = statusOf(measured(5, 0, 6));

    expect(calibrationGateOf(tooFew, REFUSING, 30, true)).toEqual({
      kind: 'go',
      warning: null,
    });
    expect(calibrationGateOf(tooFew, REFUSING, 30, false).kind).toBe('refused');
    expect(calibrationGateOf(tooFew, REFUSING, 8, true).kind).toBe('refused');
    expect(
      calibrationGateOf(
        statusOf(measured(5, 0, 6), null, MEASURING),
        REFUSING,
        30,
        true,
      ).kind,
    ).toBe('calibrating');
    expect(
      calibrationGateOf(statusOf(measured(6, 2)), REFUSING, 30, true).kind,
    ).toBe('refused');
  });

  it('waits while another replay measures it', () => {
    expect(
      calibrationGateOf(
        statusOf(measured(6, 2), null, MEASURING),
        REFUSING,
        30,
      ),
    ).toEqual({ kind: 'calibrating' });
    expect(
      calibrationGateOf(
        statusOf(measured(14, 2), null, MEASURING),
        REFUSING,
        30,
      ).kind,
    ).toBe('go');
  });

  it('only warns when the standard warns', () => {
    expect(calibrationGateOf(statusOf(measured(6, 2)), WARNING, 30)).toEqual({
      kind: 'go',
      warning: OFF_LIVE,
    });
    expect(
      calibrationGateOf(statusOf(null, null, MEASURING), WARNING, 30),
    ).toEqual({ kind: 'go', warning: null });
  });
});

describe('stopsSearch', () => {
  it('stops a search whose seed leaves no reading that tracks live, when the standard refuses', () => {
    expect(stopsSearch(measured(6, 2), REFUSING)).toBe(true);
    expect(stopsSearch(measured(9, 0, 6), REFUSING)).toBe(true);
    expect(stopsSearch(measured(14, 2), REFUSING)).toBe(false);
    expect(
      stopsSearch(
        measured(1, 2, 30, 3, { tasks: 27, succeeded: 30 }),
        REFUSING,
      ),
    ).toBe(true);
    expect(stopsSearch(measured(6, 2), WARNING)).toBe(false);
  });
});
