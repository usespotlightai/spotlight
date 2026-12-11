import {
  type AddedMarks,
  passesWith,
  readingMoveOf,
  rejudgedReadingOf,
} from '@replays/domain/services/rejudged-calibration';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { reasonOf } from '@replays/domain/value-objects/entry-reason';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { EntryOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const STANDARD = CalibrationStandard.of({});

const CLAIMS = ['Does the task.', 'Adds a test.'];

const CHANGELOG = 'Adds a CHANGELOG entry.';

const verdictOf = (
  results: readonly boolean[],
  passThreshold = 1,
  claims: readonly string[] = CLAIMS,
): JudgeVerdict =>
  JudgeVerdict.of({
    reference: true,
    claimResults: results,
    claims,
    passThreshold,
    model: 'stub/judge',
    reasons: [],
    guidance: null,
  });

const marked = (met: boolean): AddedMarks => ({
  results: [met],
  inapplicable: [],
});

interface Run {
  readonly task: number;
  readonly repeat: number;
  readonly results: readonly boolean[];
  readonly changelog: boolean | null;
  readonly checksFailed?: boolean;
}

// A calibration replay: each task's first run replayed twice.
const reading = (
  runs: readonly Run[],
  sentBack: readonly number[],
  change = {
    added: [CHANGELOG],
    removed: [] as string[],
    mustHold: [] as string[],
  },
  passThreshold = 1,
  claims: readonly string[] = CLAIMS,
) => {
  const entries = runs.map((run, position): EntryOutcome => {
    const verdict = verdictOf(run.results, passThreshold, claims);

    return partial<EntryOutcome>({
      position,
      original: RunId.of(`original_${run.task}`),
      taskId: TaskId.of(`task_${run.task}`),
      repeat: run.repeat,
      hasEnded: true,
      concluded: true,
      succeeded: !run.checksFailed && verdict.passes,
      reasons: run.checksFailed ? [reasonOf('check-failed')] : [],
    });
  });
  const all = new Set(runs.map((each) => `original_${each.task}`));
  const sent = new Set(sentBack.map((each) => `original_${each}`));

  return rejudgedReadingOf(
    { entries },
    {
      firstRuns: all,
      uncorrected: new Set([...all].filter((each) => !sent.has(each))),
      sentBack: sent,
    },
    // The harness reads the sent-back runs as their own work, judged and marked as the others are.
    entries.filter((each) => sent.has(each.original.value)),
    (position) =>
      verdictOf(runs[position]?.results ?? [], passThreshold, claims),
    change,
    (position) => {
      const run = itemAt(runs, position);

      return run && run.changelog !== null ? marked(run.changelog) : null;
    },
  );
};

const twice = (
  task: number,
  results: readonly boolean[],
  changelog: boolean | null,
): Run[] => [
  { task, repeat: 1, results, changelog },
  { task, repeat: 2, results, changelog },
];

describe('a run judged with other claims', () => {
  const verdict = verdictOf([true, false]);

  it('passes once a claim it failed is removed, and fails on an added claim it does not meet', () => {
    expect(verdict.passes).toBe(false);
    expect(
      passesWith(
        verdict,
        { added: [], removed: ['Adds a test.'], mustHold: [] },
        null,
      ),
    ).toBe(true);
    expect(
      passesWith(
        verdictOf([true, true]),
        { added: [CHANGELOG], removed: [], mustHold: [] },
        marked(false),
      ),
    ).toBe(false);
  });
});

describe('the calibration read again with an added claim', () => {
  // Accepted tasks 0-5 keep a CHANGELOG line; tasks 6-11 were sent back for leaving it out.
  const runs = [
    ...[0, 1, 2, 3, 4, 5].flatMap((task) => twice(task, [true, true], true)),
    ...[6, 7, 8, 9, 10, 11].flatMap((task) => twice(task, [true, true], false)),
  ];

  it('reads the sent-back side on-live where the station’s claims passed work people sent back', () => {
    const { before, after } = reading(runs, [6, 7, 8, 9, 10, 11]);

    expect(before).toMatchObject({
      succeeded: 12,
      runs: 12,
      sentBackSucceeded: 12,
      sentBackRuns: 12,
    });
    expect(after).toMatchObject({
      succeeded: 12,
      runs: 12,
      sentBackSucceeded: 0,
      sentBackRuns: 12,
      discordantTasks: 0,
    });
    expect(readingMoveOf(before, after, STANDARD)).toEqual({
      toward: true,
      improves: true,
      acceptedBetter: false,
      sentBackBetter: true,
      onLive: true,
      before: ['sent-back'],
      after: [],
    });
  });

  it('leaves a run whose added claim could not be marked out of both readings', () => {
    const { before, after } = reading(
      runs.map((each, at) => (at === 0 ? { ...each, changelog: null } : each)),
      [6, 7, 8, 9, 10, 11],
    );

    expect([before.runs, after.runs]).toEqual([11, 11]);
  });

  it('keeps a run failed by its checks failed, whatever the claims', () => {
    const { after } = reading(
      runs.map((each, at) =>
        at === 0
          ? { ...each, results: [true, true], checksFailed: true }
          : each,
      ),
      [6, 7, 8, 9, 10, 11],
      { added: [], removed: ['Adds a test.'], mustHold: [] },
    );

    expect(after.succeeded).toBe(11);
  });
});

describe('whether the candidate claims move the reading toward on-live', () => {
  const figures = (
    success: [number, number],
    sentBack: [number, number],
    discordant: [number, number],
  ) =>
    figuresOf({
      runs: success[1],
      succeeded: success[0],
      uncorrectedTasks: success[1] / 2,
      sentBackRuns: sentBack[1],
      sentBackSucceeded: sentBack[0],
      sentBackTasks: sentBack[1] / 2,
      pairedTasks: discordant[1],
      discordantTasks: discordant[0],
    });

  it('does not when the sent-back side gets better but A/A discordance grows', () => {
    expect(
      readingMoveOf(
        figures([10, 12], [10, 12], [1, 12]),
        figures([10, 12], [2, 12], [4, 12]),
        STANDARD,
      ).toward,
    ).toBe(false);
  });

  it('does not when the accepted side gets worse', () => {
    expect(
      readingMoveOf(
        figures([10, 12], [10, 12], [0, 12]),
        figures([6, 12], [2, 12], [0, 12]),
        STANDARD,
      ).toward,
    ).toBe(false);
  });

  it('does not when a side too thin to decide on gets worse (DOP-67)', () => {
    // One accepted task, replayed twice: the reading decides on the sent-back side alone.
    const thin = (accepted: number, sentBack: number) =>
      figuresOf({
        runs: 2,
        succeeded: accepted,
        uncorrectedTasks: 1,
        sentBackRuns: 18,
        sentBackSucceeded: sentBack,
        sentBackTasks: 9,
        pairedTasks: 10,
        discordantTasks: 0,
      });

    expect(readingMoveOf(thin(2, 16), thin(0, 0), STANDARD).toward).toBe(false);
    expect(readingMoveOf(thin(2, 16), thin(2, 0), STANDARD).toward).toBe(true);
  });

  it('does when the accepted side gets better and the sent-back side stays', () => {
    expect(
      readingMoveOf(
        figures([4, 12], [2, 12], [3, 12]),
        figures([7, 12], [2, 12], [3, 12]),
        STANDARD,
      ),
    ).toMatchObject({ toward: true, before: ['success', 'discordance'] });
  });
});

describe('a re-judged reading with must-hold claims (DOP-66)', () => {
  // Five claims at a threshold of 0.8: a run passes failing one of them.
  const FIVE = ['A.', 'B.', 'C.', 'D.', 'E.'];
  const allMet = [true, true, true, true, true];
  const missesA = [false, true, true, true, true];

  it('fails a run on an added must-hold claim the threshold would have let through', () => {
    const verdict = verdictOf(allMet, 0.8, FIVE);

    expect(
      passesWith(
        verdict,
        { added: [CHANGELOG], removed: [], mustHold: [] },
        marked(false),
      ),
    ).toBe(true);
    expect(
      passesWith(
        verdict,
        { added: [CHANGELOG], removed: [], mustHold: [CHANGELOG] },
        marked(false),
      ),
    ).toBe(false);
  });

  it('fails a run on a claim made must-hold, and passes it once that claim is gone', () => {
    const verdict = verdictOf(missesA, 0.8, FIVE);

    expect(verdict.passes).toBe(true);
    expect(
      passesWith(verdict, { added: [], removed: [], mustHold: ['A.'] }, null),
    ).toBe(false);
    expect(
      passesWith(verdict, { added: [], removed: ['A.'], mustHold: [] }, null),
    ).toBe(true);
  });

  it('reads the sent-back side on-live where only a must-hold claim fails what people sent back', () => {
    const runs = [
      ...[0, 1, 2, 3, 4, 5].flatMap((task) => twice(task, allMet, true)),
      ...[6, 7, 8, 9, 10, 11].flatMap((task) => twice(task, allMet, false)),
    ];
    const sentBack = [6, 7, 8, 9, 10, 11];
    const ordinary = reading(
      runs,
      sentBack,
      { added: [CHANGELOG], removed: [], mustHold: [] },
      0.8,
      FIVE,
    );
    const holding = reading(
      runs,
      sentBack,
      { added: [CHANGELOG], removed: [], mustHold: [CHANGELOG] },
      0.8,
      FIVE,
    );

    expect(ordinary.after.sentBackSucceeded).toBe(12);
    expect(holding.before.sentBackSucceeded).toBe(12);
    expect(holding.after).toMatchObject({
      succeeded: 12,
      sentBackSucceeded: 0,
    });
    expect(
      readingMoveOf(holding.before, holding.after, STANDARD),
    ).toMatchObject({ toward: true, sentBackBetter: true, onLive: true });
  });
});
