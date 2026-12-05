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
  calibrationOriginalsOf,
  measuredBy,
  sidesReadOf,
} from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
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

const allOf = (
  outcome: ReturnType<ReturnType<typeof liveReplay>['outcome']>,
) => {
  const all = new Set(outcome.originals.map((each) => each.value));

  return { firstRuns: all, uncorrected: all, sentBack: new Set<string>() };
};

const NONE_SENT_BACK = {
  sentBackRuns: 0,
  sentBackSucceeded: 0,
  sentBackSuccess: null,
  sentBackTasks: 0,
  missedClaims: [],
};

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
      ...NONE_SENT_BACK,
    });
  });

  it('reads success only on tasks people accepted without a correction, and discordance on every task (DOP-56)', () => {
    const outcome = liveReplay(4, 2, [
      'original_0#1',
      'original_0#2',
      'original_1#2',
    ]).outcome();

    expect(
      calibrationFiguresOf(outcome, {
        firstRuns: allOf(outcome).firstRuns,
        uncorrected: new Set(['original_2', 'original_3']),
        sentBack: new Set(),
      }),
    ).toEqual({
      runs: 4,
      succeeded: 4,
      success: 1,
      uncorrectedTasks: 2,
      pairedTasks: 4,
      discordantTasks: 1,
      discordance: 0.25,
      ...NONE_SENT_BACK,
    });
  });

  it('reads neither figure on a later run of a task at the station, which a replay cannot reproduce (DOP-60)', () => {
    const outcome = liveReplay(4, 2, [
      'original_0#1',
      'original_1#2',
      'original_2#2',
    ]).outcome();

    expect(
      calibrationFiguresOf(outcome, {
        firstRuns: new Set(['original_2', 'original_3']),
        uncorrected: new Set(['original_2', 'original_3']),
        sentBack: new Set(),
      }),
    ).toEqual({
      runs: 4,
      succeeded: 3,
      success: 0.75,
      uncorrectedTasks: 2,
      pairedTasks: 2,
      discordantTasks: 1,
      discordance: 0.5,
      ...NONE_SENT_BACK,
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
      ...NONE_SENT_BACK,
    });
    const three = liveReplay(2, 3, ['original_0#3']).outcome();

    expect(calibrationFiguresOf(three, allOf(three))).toMatchObject({
      pairedTasks: 2,
      discordantTasks: 0,
      runs: 6,
    });
  });
});

describe('calibrationFiguresOf, both ways (DOP-61)', () => {
  const verdictOf = (met: readonly boolean[], mustHold: string[] = []) =>
    JudgeVerdict.of({
      mustHold,
      reference: true,
      claimResults: met,
      claims: [
        'Does the task.',
        'Adds tests that fail without it.',
        'Notes it.',
      ],
      passThreshold: 1,
      model: 'stub/judge',
      reasons: [],
      guidance: null,
      inapplicable: met.length === 3 && !met[2] ? [2] : [],
    });

  it('reads success on replays of first runs people sent back apart from those they accepted', () => {
    const outcome = liveReplay(4, 2, [
      'original_0#1',
      'original_2#1',
      'original_2#2',
      'original_3#1',
      'original_3#2',
    ]).outcome();

    expect(
      calibrationFiguresOf(outcome, {
        firstRuns: allOf(outcome).firstRuns,
        uncorrected: new Set(['original_0', 'original_1']),
        sentBack: new Set(['original_2', 'original_3']),
      }),
    ).toMatchObject({
      runs: 4,
      succeeded: 3,
      uncorrectedTasks: 2,
      sentBackRuns: 4,
      sentBackSucceeded: 0,
      sentBackSuccess: 0,
      sentBackTasks: 2,
      pairedTasks: 4,
      discordantTasks: 1,
    });
  });

  it('names the claims failed replays of accepted work missed most, never an inapplicable one, one a passing replay missed, or one on sent-back work', () => {
    const outcome = liveReplay(3, 2, [
      'original_0#1',
      'original_0#2',
      'original_1#1',
      'original_2#1',
    ]).outcome();
    const verdicts = new Map(
      outcome.entries.map((each) => [
        each.position,
        each.original.value === 'original_2'
          ? verdictOf([false, false, false])
          : each.original.value === 'original_0' && each.repeat === 1
            ? verdictOf([false, false, false])
            : verdictOf([true, false, false]),
      ]),
    );

    expect(
      calibrationFiguresOf(
        outcome,
        {
          firstRuns: allOf(outcome).firstRuns,
          uncorrected: new Set(['original_0', 'original_1']),
          sentBack: new Set(['original_2']),
        },
        (position) => verdicts.get(position) ?? null,
      ).missedClaims,
    ).toEqual([
      { claim: 'Adds tests that fail without it.', failed: 3, mustHold: false },
      { claim: 'Does the task.', failed: 1, mustHold: false },
    ]);
  });

  it('names the must-hold claims failed replays of accepted work missed apart from, and before, the others (DOP-66)', () => {
    const outcome = liveReplay(3, 2, [
      'original_0#1',
      'original_0#2',
      'original_1#1',
    ]).outcome();
    const holding = ['Does the task.'];
    const verdicts = new Map(
      outcome.entries.map((each) => [
        each.position,
        each.original.value === 'original_0' && each.repeat === 1
          ? verdictOf([false, false, true], holding)
          : verdictOf([false, true, true], holding),
      ]),
    );

    expect(
      calibrationFiguresOf(
        outcome,
        {
          firstRuns: allOf(outcome).firstRuns,
          uncorrected: new Set(['original_0', 'original_1']),
          sentBack: new Set(),
        },
        (position) => verdicts.get(position) ?? null,
      ).missedClaims,
    ).toEqual([
      { claim: 'Does the task.', failed: 3, mustHold: true },
      { claim: 'Adds tests that fail without it.', failed: 1, mustHold: false },
    ]);
  });
});

describe('calibrationOriginalsOf', () => {
  it('keeps a run only when its own change is the one people accepted and nobody corrected it (DOP-56)', () => {
    const run = (id: string) => RunId.of(id);
    const runs = [
      run('first'),
      run('sent_back'),
      run('commented'),
      run('unaccepted'),
    ];

    expect(
      calibrationOriginalsOf(
        runs,
        new Map([
          ['first', run('first')],
          ['sent_back', run('second_round')],
          ['commented', run('commented')],
        ]),
        new Set(['commented']),
        new Set(runs.map((each) => each.value)),
      ),
    ).toMatchObject({
      uncorrected: new Set(['first']),
      sentBack: new Set(['sent_back', 'commented']),
    });
  });

  it('leaves out an accepted run that came after an earlier run of its task at the station (DOP-60)', () => {
    const run = (id: string) => RunId.of(id);

    expect(
      calibrationOriginalsOf(
        [run('first'), run('rebased')],
        new Map([
          ['first', run('first')],
          ['rebased', run('rebased')],
        ]),
        new Set(),
        new Set(['first']),
      ),
    ).toEqual({
      firstRuns: new Set(['first']),
      uncorrected: new Set(['first']),
      sentBack: new Set(),
    });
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
  const figures = (
    succeeded: number,
    discordant: number,
    uncorrected = 10,
    sentBack = { tasks: 0, runs: 0, succeeded: 0 },
  ) =>
    figuresOf({
      runs: 20,
      succeeded,
      pairedTasks: 10,
      uncorrectedTasks: uncorrected,
      discordantTasks: discordant,
      sentBackTasks: sentBack.tasks,
      sentBackRuns: sentBack.runs,
      sentBackSucceeded: sentBack.succeeded,
      missedClaims: [],
    });

  it('falls short on success below the standard and on discordance above it', () => {
    expect(calibrationShortfallsOf(figures(14, 2), STANDARD)).toEqual([]);
    expect(calibrationShortfallsOf(figures(13, 3), STANDARD)).toEqual([
      'success',
      'discordance',
    ]);
  });

  it('falls short when replays of first runs people sent back succeed more than the standard allows (DOP-61)', () => {
    const sentBack = (succeeded: number) => ({
      tasks: 5,
      runs: 10,
      succeeded,
    });

    expect(
      calibrationShortfallsOf(figures(14, 2, 5, sentBack(3)), STANDARD),
    ).toEqual([]);
    expect(
      calibrationShortfallsOf(figures(13, 2, 5, sentBack(4)), STANDARD),
    ).toEqual(['success', 'sent-back']);
  });

  it('reads no shortfall on a side with too few tasks (DOP-56, DOP-61)', () => {
    expect(
      calibrationShortfallsOf(
        figures(2, 3, 4, { tasks: 4, runs: 8, succeeded: 8 }),
        STANDARD,
      ),
    ).toEqual(['discordance']);
  });
});

describe('sidesReadOf (DOP-61)', () => {
  const sides = (uncorrectedTasks: number, sentBackTasks: number) =>
    sidesReadOf({ uncorrectedTasks, sentBackTasks }, STANDARD);

  it('reads each side with enough tasks once both together reach the minimum', () => {
    expect(sides(5, 5)).toEqual(['accepted', 'sent-back']);
    expect(sides(3, 33)).toEqual(['sent-back']);
    expect(sides(9, 1)).toEqual(['accepted']);
  });

  it('reads no side while both together have too few tasks', () => {
    expect(sides(6, 3)).toEqual([]);
    expect(sides(4, 4)).toEqual([]);
  });
});

describe('CalibrationStandard', () => {
  it('defaults to 70% success, 30% success on sent-back work, 0.2 discordance and refusing', () => {
    expect(STANDARD).toMatchObject({
      minSuccess: 0.7,
      maxSentBackSuccess: 0.3,
      maxDiscordance: 0.2,
      minTasks: 10,
      minSideTasks: 5,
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
    expect(() => CalibrationStandard.of({ maxSentBackSuccess: 2 })).toThrow(
      'from 0 to 1',
    );
  });
});
