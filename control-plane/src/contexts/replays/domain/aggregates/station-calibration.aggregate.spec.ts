import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  later,
  LIVE_FINGERPRINT,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { describe, expect, it } from 'vitest';

const STANDARD = CalibrationStandard.of({});

// The set the kept reading read, unchanged since.
const SET = {
  id: ReplaySetId.of('set_1'),
  changedAt: NOW,
  referenceQuestion: 'change',
} as const;

const figures = (paired: number, succeeded = paired) =>
  figuresOf({
    runs: paired * 2,
    succeeded,
    pairedTasks: paired,
    uncorrectedTasks: paired,
    discordantTasks: 0,
  });

const calibration = StationCalibration.measured({
  station: STATION,
  setId: ReplaySetId.of('set_1'),
  fingerprint: LIVE_FINGERPRINT,
  rubricVersion: null,
  replayId: ReplayId.of('replay_1'),
  figures: figures(12),
  at: NOW,
});

describe('StationCalibration', () => {
  it('takes the reading of a newer replay', () => {
    const remeasured = calibration.remeasured(
      {
        replayId: ReplayId.of('replay_2'),
        figures: figures(15, 3),
        at: later(1),
      },
      STANDARD,
      SET,
    );

    expect(remeasured.replayId.value).toBe('replay_2');
    expect(remeasured.figures.success).toBe(0.1);
    expect(remeasured.measuredAt).toEqual(later(1));
  });

  it('keeps a reading over an older replay, or one that scored too few tasks twice', () => {
    expect(
      calibration.remeasured(
        {
          replayId: ReplayId.of('replay_0'),
          figures: figures(20),
          at: later(-1),
        },
        STANDARD,
        SET,
      ),
    ).toBe(calibration);
    expect(
      calibration.remeasured(
        {
          replayId: ReplayId.of('replay_2'),
          figures: figures(3),
          at: later(1),
        },
        STANDARD,
        SET,
      ),
    ).toBe(calibration);
  });

  it('keeps a reading over a newer one that reads too few first runs on either side (DOP-61)', () => {
    expect(
      calibration.remeasured(
        {
          replayId: ReplayId.of('replay_2'),
          figures: figuresOf({
            runs: 8,
            succeeded: 8,
            pairedTasks: 12,
            uncorrectedTasks: 4,
            discordantTasks: 0,
            sentBackRuns: 8,
            sentBackSucceeded: 0,
            sentBackTasks: 4,
            missedClaims: [],
          }),
          at: later(1),
        },
        STANDARD,
        SET,
      ),
    ).toBe(calibration);
  });

  it('keeps a reading of the sent-back side over a newer one of the accepted side alone on the handover question, as the status decides', () => {
    const sentBackRead = StationCalibration.measured({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      fingerprint: LIVE_FINGERPRINT,
      rubricVersion: null,
      replayId: ReplayId.of('replay_1'),
      figures: figuresOf({
        runs: 8,
        succeeded: 8,
        pairedTasks: 12,
        uncorrectedTasks: 4,
        discordantTasks: 0,
        sentBackRuns: 16,
        sentBackSucceeded: 0,
        sentBackTasks: 8,
        missedClaims: [],
      }),
      at: NOW,
    });
    const acceptedOnly = {
      replayId: ReplayId.of('replay_2'),
      figures: figures(12),
      at: later(1),
    };

    const handover = { ...SET, referenceQuestion: 'handover' } as const;

    expect(sentBackRead.remeasured(acceptedOnly, STANDARD, handover)).toBe(
      sentBackRead,
    );
    expect(
      sentBackRead.remeasured(acceptedOnly, STANDARD, SET).replayId.value,
    ).toBe('replay_2');
    // Once the set's runs changed after it, the kept reading no longer stands for the set, so the newer one replaces it.
    expect(
      sentBackRead.remeasured(acceptedOnly, STANDARD, {
        ...handover,
        changedAt: later(1),
      }).replayId.value,
    ).toBe('replay_2');
    expect(
      sentBackRead.remeasured(acceptedOnly, STANDARD, {
        ...handover,
        id: ReplaySetId.of('set_2'),
      }).replayId.value,
    ).toBe('replay_2');
  });

  it('takes what its own replay reads now on the sent-back side, or of the claims it missed (DOP-61)', () => {
    const missed = calibration.remeasured(
      {
        replayId: ReplayId.of('replay_1'),
        figures: figuresOf({
          runs: 24,
          succeeded: 12,
          pairedTasks: 12,
          uncorrectedTasks: 12,
          discordantTasks: 0,
          missedClaims: [{ claim: 'Adds a test.', failed: 12 }],
        }),
        at: later(1),
      },
      STANDARD,
      SET,
    );

    expect(missed).not.toBe(calibration);
    expect(missed.figures.missedClaims).toEqual([
      { claim: 'Adds a test.', failed: 12, mustHold: false },
    ]);
    expect(() =>
      missed.remeasured(
        {
          replayId: ReplayId.of('replay_1'),
          figures: figuresOf({
            runs: 24,
            succeeded: 12,
            pairedTasks: 12,
            uncorrectedTasks: 12,
            discordantTasks: 0,
            missedClaims: [{ claim: 'Adds a test.', failed: 13 }],
          }),
          at: later(2),
        },
        STANDARD,
        SET,
      ),
    ).toThrow('counts more');
  });

  it('takes what its own replay reads now of the comparison with the accepted run, never more misses than failed replays (R10-11)', () => {
    const reread = (referenceMisses: number, at: number) =>
      calibration.remeasured(
        {
          replayId: ReplayId.of('replay_1'),
          figures: figuresOf({
            runs: 24,
            succeeded: 12,
            pairedTasks: 12,
            uncorrectedTasks: 12,
            discordantTasks: 0,
            referenceMisses,
          }),
          at: later(at),
        },
        STANDARD,
        SET,
      );

    const missed = reread(9, 1);

    expect(missed).not.toBe(calibration);
    expect(missed.figures.referenceMisses).toBe(9);
    expect(() => reread(13, 2)).toThrow('counts more');
  });

  it('changes nothing when its own replay reads the same pass rule, whatever order its fields were stored in', () => {
    const kept = calibration.remeasured(
      {
        replayId: ReplayId.of('replay_1'),
        figures: figures(12),
        passRule: {
          claims: 2,
          matchedRuns: 20,
          claimsMet: [20, 18],
          passThreshold: 0.5,
          succeededAtThreshold: 22,
        },
        at: later(1),
      },
      STANDARD,
      SET,
    );

    expect(
      kept.remeasured(
        {
          replayId: ReplayId.of('replay_1'),
          figures: figures(12),
          passRule: {
            succeededAtThreshold: 22,
            passThreshold: 0.5,
            claimsMet: [20, 18],
            matchedRuns: 20,
            claims: 2,
          },
          at: later(2),
        },
        STANDARD,
        SET,
      ),
    ).toBe(kept);
  });

  it('says what a search of its station is gated on changed when read, read again or let go, and not when it reads the same (R11-P3-27)', () => {
    const changed = {
      kind: 'station-calibration.changed',
      workspaceId: STATION.workspaceId,
      lineId: STATION.lineId,
      stationId: STATION.stationId,
    };
    const read = StationCalibration.measured({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      fingerprint: LIVE_FINGERPRINT,
      rubricVersion: null,
      replayId: ReplayId.of('replay_1'),
      figures: figures(12),
      at: NOW,
    });

    expect(read.pullEvents()).toEqual([expect.objectContaining(changed)]);
    expect(
      read
        .remeasured(
          {
            replayId: ReplayId.of('replay_1'),
            figures: figures(12),
            at: later(1),
          },
          STANDARD,
          SET,
        )
        .pullEvents(),
    ).toEqual([]);
    expect(
      read
        .remeasured(
          {
            replayId: ReplayId.of('replay_2'),
            figures: figures(15, 3),
            at: later(1),
          },
          STANDARD,
          SET,
        )
        .pullEvents(),
    ).toEqual([expect.objectContaining(changed)]);
    expect(read.delete().pullEvents()).toEqual([
      expect.objectContaining(changed),
    ]);
  });

  it('changes nothing when its own replay reads the same', () => {
    expect(
      calibration.remeasured(
        {
          replayId: ReplayId.of('replay_1'),
          figures: figures(12),
          at: later(1),
        },
        STANDARD,
        SET,
      ),
    ).toBe(calibration);
  });

  it('takes the pass rule its own replay reads now, though its figures are the same', () => {
    const passRule = {
      claims: 2,
      matchedRuns: 20,
      claimsMet: [20, 18],
      passThreshold: 0.5,
      succeededAtThreshold: 22,
    };

    expect(
      calibration.remeasured(
        {
          replayId: ReplayId.of('replay_1'),
          figures: figures(12),
          passRule,
          at: later(1),
        },
        STANDARD,
        SET,
      ).passRule,
    ).toEqual(passRule);
  });

  it('never counts more successes or discordant tasks than it measured', () => {
    expect(() =>
      StationCalibration.rehydrate({
        station: STATION,
        setId: ReplaySetId.of('set_1'),
        fingerprint: LIVE_FINGERPRINT,
        agentFingerprint: null,
        rubricVersion: null,
        replayId: ReplayId.of('replay_1'),
        figures: figuresOf({
          runs: 2,
          succeeded: 3,
          pairedTasks: 1,
          uncorrectedTasks: 1,
          discordantTasks: 0,
        }),
        passRule: null,
        measuredAt: NOW,
        version: 0,
      }),
    ).toThrow('counts more successes');
  });

  it('never counts more distinct paired tasks than pairs (DOP-78)', () => {
    expect(() =>
      StationCalibration.measured({
        station: STATION,
        setId: ReplaySetId.of('set_1'),
        fingerprint: LIVE_FINGERPRINT,
        rubricVersion: null,
        replayId: ReplayId.of('replay_1'),
        figures: { ...figures(12), distinctPairedTasks: 13 },
        at: NOW,
      }),
    ).toThrow('counts more');
    expect(() =>
      StationCalibration.measured({
        station: STATION,
        setId: ReplaySetId.of('set_1'),
        fingerprint: LIVE_FINGERPRINT,
        rubricVersion: null,
        replayId: ReplayId.of('replay_1'),
        figures: { ...figures(12), distinctPairedTasks: 0 },
        at: NOW,
      }),
    ).toThrow('counts more');
  });

  it('never derives a pass rule from runs it did not score', () => {
    expect(() =>
      StationCalibration.rehydrate({
        station: STATION,
        setId: ReplaySetId.of('set_1'),
        fingerprint: LIVE_FINGERPRINT,
        agentFingerprint: null,
        rubricVersion: null,
        replayId: ReplayId.of('replay_1'),
        figures: figures(12),
        passRule: {
          claims: 2,
          matchedRuns: 30,
          claimsMet: [30, 20],
          passThreshold: 0.5,
          succeededAtThreshold: 24,
        },
        measuredAt: NOW,
        version: 0,
      }),
    ).toThrow('runs it did not score');
  });

  it('takes a newer reading refused by gate (c) over a calibrated one, so the station stops tracking live (R11)', () => {
    const passedEverySentBack = {
      replayId: ReplayId.of('replay_2'),
      figures: figuresOf({
        runs: 86,
        succeeded: 86,
        pairedTasks: 43,
        uncorrectedTasks: 43,
        discordantTasks: 0,
        sentBackRuns: 2,
        sentBackSucceeded: 2,
        sentBackTasks: 2,
        sentBackMeasure: 'own-work',
        missedClaims: [],
      }),
      at: later(1),
    };

    expect(
      calibration.remeasured(passedEverySentBack, STANDARD, SET).replayId.value,
    ).toBe('replay_2');
  });
});
