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

const measured = (
  succeeded: number,
  discordant: number,
  paired = 10,
  uncorrected = paired,
) =>
  StationCalibration.measured({
    station: STATION,
    setId: ReplaySetId.of('set_1'),
    fingerprint: LIVE_FINGERPRINT,
    rubricVersion: null,
    replayId: ReplayId.of('replay_1'),
    figures: figuresOf({
      runs: paired * 2,
      succeeded,
      pairedTasks: paired,
      uncorrectedTasks: uncorrected,
      discordantTasks: discordant,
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

  it('reads too few, not off live, when too few tasks were accepted without a correction to read success on (DOP-56)', () => {
    expect(statusOf(measured(10, 1, 10, 6)).kind).toBe('too-few');
    expect(statusOf(measured(10, 3, 10, 6))).toMatchObject({
      kind: 'off-live',
      shortfalls: ['discordance'],
    });
  });
});

describe('calibrationGateOf', () => {
  const OFF_LIVE = {
    kind: 'replay-off-live',
    shortfalls: ['success'],
    success: 0.3,
    discordance: 0.2,
    runs: 20,
    pairedTasks: 10,
    minSuccess: 0.7,
    maxDiscordance: 0.2,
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
        tasks: 30,
        uncorrectedTasks: 30,
        measured: true,
      },
    });
    expect(calibrationGateOf(statusOf(null, null), REFUSING, 8)).toMatchObject({
      kind: 'refused',
      warning: { kind: 'replay-uncalibrated', tasks: 8, measured: false },
    });
  });

  it('refuses to seed a set with too few tasks people accepted without a correction (DOP-56)', () => {
    expect(
      calibrationGateOf(statusOf(null, null), REFUSING, 30, false, 7),
    ).toEqual({
      kind: 'refused',
      warning: {
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        tasks: 30,
        uncorrectedTasks: 7,
        measured: false,
      },
    });
    expect(
      calibrationGateOf(statusOf(measured(5, 0, 6)), REFUSING, 30, true, 7)
        .kind,
    ).toBe('refused');
    expect(
      calibrationGateOf(statusOf(measured(14, 2)), REFUSING, 30, false, 7),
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
    expect(stopsSearch(measured(6, 2), WARNING)).toBe(false);
  });
});
