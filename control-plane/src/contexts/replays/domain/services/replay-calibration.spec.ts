import {
  aSet,
  candidateOf,
  replayedAs,
  replayFor,
} from '@replays/domain/replays.fake-spec';
import {
  calibrationFiguresOf,
  calibrationShortfallsOf,
  figuresOf,
  measuredBy,
} from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { describe, expect, it } from 'vitest';

const LIVE = candidateOf('live');

const STANDARD = CalibrationStandard.of({});

const liveReplay = (
  tasks: number,
  repeats: number,
  failing: readonly string[],
  runSubset: Parameters<typeof replayFor>[3] = null,
) =>
  replayedAs(
    replayFor(
      aSet(tasks),
      'replay_live',
      LIVE.id.value,
      runSubset,
      true,
      repeats,
    ),
    (original, repeat) =>
      failing.includes(`${original}#${repeat}`) ? 'failed' : 'completed',
  );

describe('calibrationFiguresOf', () => {
  it('measures success over every scored run and discordance over the tasks scored twice', () => {
    const figures = calibrationFiguresOf(
      liveReplay(4, 2, [
        'original_0#1',
        'original_0#2',
        'original_1#2',
        'original_2#1',
      ]).outcome(),
    );

    expect(figures).toEqual({
      runs: 8,
      succeeded: 4,
      success: 0.5,
      pairedTasks: 4,
      discordantTasks: 2,
      discordance: 0.5,
    });
  });

  it('pairs the first two scored repeats of a task, and counts nothing still running', () => {
    const running = replayFor(
      aSet(3),
      'replay_running',
      LIVE.id.value,
      null,
      true,
      2,
    );

    expect(calibrationFiguresOf(running.outcome())).toEqual({
      runs: 0,
      succeeded: 0,
      success: null,
      pairedTasks: 0,
      discordantTasks: 0,
      discordance: null,
    });
    expect(
      calibrationFiguresOf(liveReplay(2, 3, ['original_0#3']).outcome()),
    ).toMatchObject({ pairedTasks: 2, discordantTasks: 0, runs: 6 });
  });
});

describe('measuredBy', () => {
  it('takes an ended replay of the whole set by the live config, every run at least twice', () => {
    const outcome = liveReplay(3, 2, []).outcome();

    expect(measuredBy(outcome, LIVE)).toBe(true);
    expect(measuredBy(outcome, candidateOf('searched'))).toBe(false);
    expect(measuredBy(liveReplay(3, 1, []).outcome(), LIVE)).toBe(false);
    expect(
      measuredBy(
        replayFor(
          aSet(3),
          'replay_running',
          LIVE.id.value,
          null,
          true,
          2,
        ).outcome(),
        LIVE,
      ),
    ).toBe(false);
  });
});

describe('calibrationShortfallsOf', () => {
  const figures = (succeeded: number, discordant: number) =>
    figuresOf({
      runs: 20,
      succeeded,
      pairedTasks: 10,
      discordantTasks: discordant,
    });

  it('falls short on success below the standard and on discordance above it', () => {
    expect(calibrationShortfallsOf(figures(14, 2), STANDARD)).toEqual([]);
    expect(calibrationShortfallsOf(figures(13, 3), STANDARD)).toEqual([
      'success',
      'discordance',
    ]);
  });
});

describe('CalibrationStandard', () => {
  it('defaults to 70% success, 0.2 discordance and refusing', () => {
    expect(STANDARD).toMatchObject({
      minSuccess: 0.7,
      maxDiscordance: 0.2,
      minTasks: 10,
      refuses: true,
    });
  });

  it('takes only shares from 0 to 1', () => {
    expect(() => CalibrationStandard.of({ minSuccess: 1.2 })).toThrow(
      'from 0 to 1',
    );
    expect(() => CalibrationStandard.of({ maxDiscordance: -0.1 })).toThrow(
      'from 0 to 1',
    );
  });
});
