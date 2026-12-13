import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  LIVE_FINGERPRINT,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { calibrationLackOf } from '@replays/domain/services/calibration-lack';
import { calibrationStatusOf } from '@replays/domain/services/calibration-status';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { describe, expect, it } from 'vitest';

const STANDARD = CalibrationStandard.of({});

// Each task of a side is replayed twice.
const reading = (input: {
  readonly paired: number;
  readonly uncorrected: number;
  readonly succeeded: number;
  readonly sentBack?: number;
  readonly sentBackSucceeded?: number;
  readonly discordant?: number;
}) =>
  StationCalibration.measured({
    station: STATION,
    setId: ReplaySetId.of('set_1'),
    fingerprint: LIVE_FINGERPRINT,
    rubricVersion: null,
    replayId: ReplayId.of('replay_1'),
    figures: figuresOf({
      runs: input.uncorrected * 2,
      succeeded: input.succeeded,
      pairedTasks: input.paired,
      uncorrectedTasks: input.uncorrected,
      discordantTasks: input.discordant ?? 0,
      sentBackRuns: (input.sentBack ?? 0) * 2,
      sentBackSucceeded: input.sentBackSucceeded ?? 0,
      sentBackTasks: input.sentBack ?? 0,
    }),
    at: NOW,
  });

const lackOf = (
  calibration: StationCalibration,
  question: ReferenceQuestion,
  set: {
    readonly tasks: number;
    readonly uncorrectedTasks: number;
    readonly sentBackTasks: number;
  },
) =>
  calibrationLackOf(
    calibrationStatusOf({
      current: calibration,
      newest: calibration,
      measuring: null,
      standard: STANDARD,
      question,
    }),
    STANDARD,
    question,
    { tasks: set.tasks, sides: set },
  );

describe('calibrationLackOf (R10-23)', () => {
  it('names too few tasks replayed twice, and how many more tasks the set needs when it holds too few', () => {
    const short = reading({ paired: 9, uncorrected: 9, succeeded: 18 });

    expect(
      lackOf(short, 'change', {
        tasks: 8,
        uncorrectedTasks: 8,
        sentBackTasks: 0,
      }),
    ).toEqual({
      kind: 'paired',
      read: 9,
      needed: 10,
      set: { lack: 'tasks', more: 2 },
    });
    expect(
      lackOf(short, 'change', {
        tasks: 12,
        uncorrectedTasks: 12,
        sentBackTasks: 0,
      }),
    ).toMatchObject({ kind: 'paired', set: null });
  });

  it('names too few sent-back tasks read on the handover question, and how many more the set needs', () => {
    const accepted = reading({
      paired: 12,
      uncorrected: 9,
      succeeded: 18,
      sentBack: 3,
    });

    expect(
      lackOf(accepted, 'handover', {
        tasks: 12,
        uncorrectedTasks: 9,
        sentBackTasks: 3,
      }),
    ).toEqual({
      kind: 'sent-back',
      read: 3,
      needed: 5,
      set: { lack: 'sent-back', more: 2 },
    });
    expect(
      lackOf(accepted, 'handover', {
        tasks: 14,
        uncorrectedTasks: 9,
        sentBackTasks: 5,
      }),
    ).toMatchObject({ kind: 'sent-back', set: null });
  });

  it('names the figures that miss their bars, with their counts', () => {
    expect(
      lackOf(reading({ paired: 10, uncorrected: 10, succeeded: 9 }), 'change', {
        tasks: 10,
        uncorrectedTasks: 10,
        sentBackTasks: 0,
      }),
    ).toEqual({
      kind: 'off-live',
      misses: [{ figure: 'success', count: 9, of: 20, bar: 0.7 }],
    });
  });

  it('lacks nothing on a reading that tracks live', () => {
    expect(
      lackOf(
        reading({ paired: 10, uncorrected: 10, succeeded: 20 }),
        'change',
        { tasks: 10, uncorrectedTasks: 10, sentBackTasks: 0 },
      ),
    ).toBeNull();
  });
});

describe('calibrationLackOf on gate (c) (R11, Leon)', () => {
  it('marks a sent-back miss of a change station that passed every sent-back task it saw, so it is not read against the bar', () => {
    const refused = reading({
      paired: 20,
      uncorrected: 20,
      succeeded: 40,
      sentBack: 2,
      sentBackSucceeded: 4,
    });
    const set = { tasks: 22, uncorrectedTasks: 20, sentBackTasks: 2 };

    expect(lackOf(refused, 'change', set)).toEqual({
      kind: 'off-live',
      misses: [
        {
          figure: 'sent-back',
          count: 4,
          of: 4,
          bar: STANDARD.maxSentBackSuccess,
          passedEverySeen: true,
        },
      ],
    });
  });

  it('leaves a sent-back miss read by the bar unmarked', () => {
    const loose = reading({
      paired: 20,
      uncorrected: 20,
      succeeded: 40,
      sentBack: 5,
      sentBackSucceeded: 10,
    });
    const lack = lackOf(loose, 'change', {
      tasks: 25,
      uncorrectedTasks: 20,
      sentBackTasks: 5,
    });

    expect(lack).toEqual({
      kind: 'off-live',
      misses: [
        {
          figure: 'sent-back',
          count: 10,
          of: 10,
          bar: STANDARD.maxSentBackSuccess,
        },
      ],
    });
  });
});
