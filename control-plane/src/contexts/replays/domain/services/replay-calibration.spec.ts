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
  uncorrectedOriginalsOf,
} from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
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

const allOf = (outcome: ReturnType<ReturnType<typeof liveReplay>['outcome']>) =>
  new Set(outcome.originals.map((each) => each.value));

describe('calibrationFiguresOf', () => {
  it('measures success over every scored run and discordance over the tasks scored twice', () => {
    const outcome = liveReplay(4, 2, [
      'original_0#1',
      'original_0#2',
      'original_1#2',
      'original_2#1',
    ]).outcome();

    expect(calibrationFiguresOf(outcome, allOf(outcome))).toEqual({
      runs: 8,
      succeeded: 4,
      success: 0.5,
      uncorrectedTasks: 4,
      pairedTasks: 4,
      discordantTasks: 2,
      discordance: 0.5,
    });
  });

  it('reads success only on tasks people accepted without a correction, and discordance on every task (DOP-56)', () => {
    const outcome = liveReplay(4, 2, [
      'original_0#1',
      'original_0#2',
      'original_1#2',
    ]).outcome();

    expect(
      calibrationFiguresOf(outcome, new Set(['original_2', 'original_3'])),
    ).toEqual({
      runs: 4,
      succeeded: 4,
      success: 1,
      uncorrectedTasks: 2,
      pairedTasks: 4,
      discordantTasks: 1,
      discordance: 0.25,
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

    expect(
      calibrationFiguresOf(running.outcome(), allOf(running.outcome())),
    ).toEqual({
      runs: 0,
      succeeded: 0,
      success: null,
      uncorrectedTasks: 0,
      pairedTasks: 0,
      discordantTasks: 0,
      discordance: null,
    });
    const three = liveReplay(2, 3, ['original_0#3']).outcome();

    expect(calibrationFiguresOf(three, allOf(three))).toMatchObject({
      pairedTasks: 2,
      discordantTasks: 0,
      runs: 6,
    });
  });
});

describe('uncorrectedOriginalsOf', () => {
  it('keeps a run only when its own change is the one people accepted and nobody corrected it (DOP-56)', () => {
    const run = (id: string) => RunId.of(id);

    expect(
      uncorrectedOriginalsOf(
        [run('first'), run('sent_back'), run('commented'), run('unaccepted')],
        new Map([
          ['first', run('first')],
          ['sent_back', run('second_round')],
          ['commented', run('commented')],
        ]),
        new Set(['commented']),
      ),
    ).toEqual(new Set(['first']));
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
  const figures = (succeeded: number, discordant: number, uncorrected = 10) =>
    figuresOf({
      runs: 20,
      succeeded,
      pairedTasks: 10,
      uncorrectedTasks: uncorrected,
      discordantTasks: discordant,
    });

  it('falls short on success below the standard and on discordance above it', () => {
    expect(calibrationShortfallsOf(figures(14, 2), STANDARD)).toEqual([]);
    expect(calibrationShortfallsOf(figures(13, 3), STANDARD)).toEqual([
      'success',
      'discordance',
    ]);
  });

  it('reads no success shortfall off too few tasks accepted without a correction (DOP-56)', () => {
    expect(calibrationShortfallsOf(figures(8, 3, 9), STANDARD)).toEqual([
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
