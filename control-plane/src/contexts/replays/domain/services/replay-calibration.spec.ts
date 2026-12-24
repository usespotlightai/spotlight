import type { ScoredRun } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import {
  aSet,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  later,
  measuresOf,
  NOW,
  PASSED,
  REFERENCE_MET,
  replayedAs,
  replayFor,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import type { CalibrationResume } from '@replays/domain/services/calibration-resume';
import {
  barReadingOf,
  borderlinesOf,
  clearlyWorseOf,
  calibrationFiguresOf,
  calibrationShortfallsOf,
  figuresOf,
  calibrationOrderOf,
  calibrationOriginalsOf,
  grownEntriesOf,
  pooledReadingOf,
  growthRunsOf,
  readsSidesFor,
  isEnoughToCalibrate,
  lacksSentBackSide,
  setLackOf,
  uncalibratedCauseOf,
  decidesFor,
  grownBy,
  growthHeld,
  growthPaused,
  measuredBy,
  standsAsReading,
  passedEverySentBackSeen,
  patternNoiseOf,
  replayPairsOf,
  sentBackLackOf,
  sidesReadOf,
  wilsonBoundsOf,
} from '@replays/domain/services/replay-calibration';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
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
  sentBackMeasure: 'own-work',
  missedClaims: [],
  referenceMisses: 0,
  unreachedRuns: 0,
  conflictOnlyRuns: 0,
  unattributedRuns: 0,
};

// The judge's verdict on the own work of these first runs, passing those named, at positions after any replay's.
const ownWorkOf = (
  originals: readonly string[],
  passing: readonly string[] = [],
): readonly ScoredRun[] =>
  originals.map((original, at) => ({
    position: 1000 + at,
    original: RunId.of(original),
    taskId: TaskId.of(`task_${original}`),
    hasEnded: true,
    concluded: true,
    succeeded: passing.includes(original),
    reasons: [],
  }));

describe('calibrationFiguresOf', () => {
  it('counts the replays of first runs that never reached the agent, and reads nothing of them (R11-P3-14)', () => {
    const replay = replayFor(
      aSet(2),
      'replay_live',
      LIVE.id.value,
      null,
      true,
      2,
    );
    const reserved = replay.reserving(
      slots(replay.entries.length),
      runIds(),
      NOW,
    );
    const ended = reserved.entries.reduce((built, entry) => {
      const run = entry.run;

      if (!run) {
        throw new Error('the entry has no run');
      }

      const confirmed = built.confirm(run, FINGERPRINT, NOW);

      return entry.original.value === 'original_0' && entry.repeat === 1
        ? confirmed.recordRunEnd(
            run,
            endOf('failed', { failure: 'credential-rejected' }),
          )
        : confirmed
            .recordRunEnd(run, endOf('completed'))
            .recordReview(run, PASSED, null, later(60_000))
            .measure(run, measuresOf(1, 60_000, 10, 'USD'), later(61_000))
            .recordVerdict(run, REFERENCE_MET, later(62_000));
    }, reserved);
    const outcome = ended.outcome();
    const figures = calibrationFiguresOf(outcome, allOf(outcome), []);

    expect(figures.unreachedRuns).toBe(1);
    expect(figures.runs).toBe(3);
    expect(figures.succeeded).toBe(3);
  });

  it('counts the first runs it left out as sent back only for a conflict with their base, and reads neither side of them (R11-P3-47)', () => {
    const outcome = liveReplay(3, 2, []).outcome();
    const figures = calibrationFiguresOf(
      outcome,
      {
        firstRuns: new Set(['original_0', 'original_1', 'original_2']),
        uncorrected: new Set(['original_0', 'original_1']),
        sentBack: new Set(),
        conflictOnly: new Set(['original_2']),
      },
      ownWorkOf(['original_2'], ['original_2']),
    );

    expect(figures).toMatchObject({
      runs: 4,
      sentBackRuns: 0,
      conflictOnlyRuns: 1,
    });
  });

  it('measures success over every scored run and discordance over the tasks scored twice', () => {
    const outcome = liveReplay(4, 2, [
      'original_0#1',
      'original_0#2',
      'original_1#2',
      'original_2#1',
    ]).outcome();

    expect(calibrationFiguresOf(outcome, allOf(outcome), [])).toEqual({
      runs: 8,
      succeeded: 4,
      success: 0.5,
      uncorrectedTasks: 4,
      pairedTasks: 4,
      distinctPairedTasks: 4,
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
      calibrationFiguresOf(
        outcome,
        {
          firstRuns: allOf(outcome).firstRuns,
          uncorrected: new Set(['original_2', 'original_3']),
          sentBack: new Set(),
        },
        [],
      ),
    ).toEqual({
      runs: 4,
      succeeded: 4,
      success: 1,
      uncorrectedTasks: 2,
      pairedTasks: 4,
      distinctPairedTasks: 4,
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
      calibrationFiguresOf(
        outcome,
        {
          firstRuns: new Set(['original_2', 'original_3']),
          uncorrected: new Set(['original_2', 'original_3']),
          sentBack: new Set(),
        },
        [],
      ),
    ).toEqual({
      runs: 4,
      succeeded: 3,
      success: 0.75,
      uncorrectedTasks: 2,
      pairedTasks: 2,
      distinctPairedTasks: 2,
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
      calibrationFiguresOf(running.outcome(), allOf(running.outcome()), []),
    ).toEqual({
      runs: 0,
      succeeded: 0,
      success: null,
      uncorrectedTasks: 0,
      pairedTasks: 0,
      distinctPairedTasks: 0,
      discordantTasks: 0,
      discordance: null,
      ...NONE_SENT_BACK,
    });
    const three = liveReplay(2, 3, ['original_0#3']).outcome();

    expect(calibrationFiguresOf(three, allOf(three), [])).toMatchObject({
      pairedTasks: 2,
      discordantTasks: 0,
      runs: 6,
    });
  });
});

describe('calibrationFiguresOf, both ways (DOP-61)', () => {
  const verdictOf = (
    met: readonly boolean[],
    mustHold: string[] = [],
    reference = true,
  ) =>
    JudgeVerdict.of({
      mustHold,
      reference,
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

  it('reads the work people sent back on the judge’s verdict on it, apart from replays of the work they accepted (R11-P3-18)', () => {
    const outcome = liveReplay(4, 2, [
      'original_0#1',
      'original_2#1',
      'original_2#2',
      'original_3#1',
      'original_3#2',
    ]).outcome();

    expect(
      calibrationFiguresOf(
        outcome,
        {
          firstRuns: allOf(outcome).firstRuns,
          uncorrected: new Set(['original_0', 'original_1']),
          sentBack: new Set(['original_2', 'original_3']),
        },
        ownWorkOf(['original_2', 'original_3'], ['original_3']),
      ),
    ).toMatchObject({
      runs: 4,
      succeeded: 3,
      uncorrectedTasks: 2,
      sentBackRuns: 2,
      sentBackSucceeded: 1,
      sentBackSuccess: 0.5,
      sentBackTasks: 2,
      sentBackMeasure: 'own-work',
      pairedTasks: 4,
      discordantTasks: 1,
    });
  });

  it('never reads a replay of work people sent back on the sent-back side: a replay starts from its base and cannot meet a conflict the base made later (R11-P3-18)', () => {
    // r11-a Implementation: the replays of conflict send-backs all succeeded, and the judge was right.
    const outcome = liveReplay(4, 2, ['original_0#1']).outcome();
    const originals = {
      firstRuns: allOf(outcome).firstRuns,
      uncorrected: new Set(['original_0', 'original_1']),
      sentBack: new Set(['original_2', 'original_3']),
    };

    expect(calibrationFiguresOf(outcome, originals, [])).toMatchObject({
      sentBackRuns: 0,
      sentBackSucceeded: 0,
      sentBackTasks: 0,
      pairedTasks: 4,
    });
    expect(
      calibrationFiguresOf(
        outcome,
        originals,
        ownWorkOf(['original_1', 'original_2', 'original_3']),
      ),
    ).toMatchObject({ sentBackRuns: 2, sentBackSucceeded: 0, runs: 4 });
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
        [],
        (position) => verdicts.get(position) ?? null,
      ).missedClaims,
    ).toEqual([
      { claim: 'Adds tests that fail without it.', failed: 3, mustHold: false },
      { claim: 'Does the task.', failed: 1, mustHold: false },
    ]);
  });

  it('counts the failed replays of accepted work that missed the comparison with the accepted run, never a passing one or one on sent-back work (R10-11)', () => {
    const outcome = liveReplay(3, 2, [
      'original_0#1',
      'original_0#2',
      'original_1#1',
      'original_2#1',
    ]).outcome();
    const verdicts = new Map(
      outcome.entries.map((each) => [
        each.position,
        // original_1's second replay passed on its run's own outcome, whatever the verdict says.
        each.original.value === 'original_1' && each.repeat === 1
          ? verdictOf([true, false, true])
          : verdictOf([true, true, true], [], false),
      ]),
    );

    const figures = calibrationFiguresOf(
      outcome,
      {
        firstRuns: allOf(outcome).firstRuns,
        uncorrected: new Set(['original_0', 'original_1']),
        sentBack: new Set(['original_2']),
      },
      [],
      (position) => verdicts.get(position) ?? null,
    );

    expect(figures.referenceMisses).toBe(2);
    expect(figures.missedClaims).toEqual([
      { claim: 'Adds tests that fail without it.', failed: 1, mustHold: false },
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
        [],
        (position) => verdicts.get(position) ?? null,
      ).missedClaims,
    ).toEqual([
      { claim: 'Does the task.', failed: 3, mustHold: true },
      { claim: 'Adds tests that fail without it.', failed: 1, mustHold: false },
    ]);
  });
});

describe('calibrationOriginalsOf', () => {
  const run = (id: string) => RunId.of(id);
  const none = new Set<string>();
  const verdicts = (
    cameBack: readonly string[],
    rest: {
      readonly faulted?: readonly string[];
      readonly awaiting?: readonly string[];
      readonly conflictOnly?: readonly string[];
      readonly conflictAfterDone?: readonly string[];
      readonly laterRuns?: ReadonlyMap<string, readonly string[]>;
      readonly sentBackByPerson?: readonly string[];
      readonly keptWork?: ReadonlyMap<string, string>;
    } = {},
  ) => ({
    cameBack: new Set(cameBack),
    faulted: new Set(rest.faulted ?? cameBack),
    awaiting: new Set(rest.awaiting ?? []),
    conflictOnly: new Set(rest.conflictOnly ?? []),
    conflictAfterDone: new Set(rest.conflictAfterDone ?? []),
    laterRuns: rest.laterRuns ?? new Map<string, readonly string[]>(),
    sentBackByPerson: new Set(rest.sentBackByPerson ?? []),
    keptWork: rest.keptWork ?? new Map<string, string>(),
  });

  it('sends back a run a correction faults, and keeps one of a task people accepted otherwise (DOP-56)', () => {
    const runs = [
      run('first'),
      run('sent_back'),
      run('commented'),
      run('unaccepted'),
    ];

    expect(
      calibrationOriginalsOf(
        runs,
        new Set(['first', 'sent_back', 'commented']),
        new Set(runs.map((each) => each.value)),
        verdicts(['sent_back', 'commented']),
      ),
    ).toMatchObject({
      uncorrected: new Set(['first']),
      sentBack: new Set(['sent_back', 'commented']),
    });
  });

  it('keeps a first run on the accepted side when its task only came round again to rebase onto a moved base (R11-P3-13)', () => {
    expect(
      calibrationOriginalsOf(
        [run('first')],
        new Set(['first']),
        new Set(['first']),
        verdicts([]),
      ),
    ).toMatchObject({
      uncorrected: new Set(['first']),
      sentBack: none,
    });
  });

  it('leaves a first run on neither side while a reply to it waits to be classified, and sends it back once one faults it (R11-P3-13)', () => {
    const runs = [run('replied'), run('faulted_too'), run('plain')];

    expect(
      calibrationOriginalsOf(
        runs,
        new Set(['replied', 'faulted_too', 'plain']),
        new Set(['replied', 'faulted_too', 'plain']),
        verdicts(['faulted_too'], { awaiting: ['replied', 'faulted_too'] }),
      ),
    ).toMatchObject({
      uncorrected: new Set(['plain']),
      sentBack: new Set(['faulted_too']),
    });
  });

  it('leaves out an accepted run that came after an earlier run of its task at the station (DOP-60)', () => {
    expect(
      calibrationOriginalsOf(
        [run('first'), run('rebased')],
        new Set(['first', 'rebased']),
        new Set(['first']),
        verdicts([]),
      ),
    ).toEqual({
      firstRuns: new Set(['first']),
      uncorrected: new Set(['first']),
      sentBack: none,
      conflictOnly: none,
      unattributed: none,
    });
  });

  it('leaves a first run sent back only for a conflict with its base off both sides, and keeps one sent back for its change too (R11-P3-47)', () => {
    const runs = [run('clean'), run('conflict'), run('defect')];
    const all = new Set(runs.map((each) => each.value));

    expect(
      calibrationOriginalsOf(
        runs,
        all,
        all,
        verdicts(['conflict', 'defect'], { conflictOnly: ['conflict'] }),
      ),
    ).toEqual({
      firstRuns: all,
      uncorrected: new Set(['clean']),
      sentBack: new Set(['defect']),
      conflictOnly: new Set(['conflict']),
      unattributed: none,
    });
  });

  it('sends back only a run a correction faults: one the line moved back for a conflict is conflict-only, and one that came back with nothing faulting it is unattributed (R11-P3-49)', () => {
    const runs = [
      run('defect'),
      run('line_conflict'),
      run('checks_failed'),
      run('base_moved'),
    ];
    const all = new Set(runs.map((each) => each.value));

    expect(
      calibrationOriginalsOf(
        runs,
        all,
        all,
        verdicts(['defect', 'line_conflict', 'checks_failed'], {
          faulted: ['defect'],
          // The line moved base_moved back for a conflict too, but its station kept the work: the base moved under it.
          conflictOnly: ['line_conflict', 'base_moved'],
        }),
      ),
    ).toEqual({
      firstRuns: all,
      uncorrected: new Set(['base_moved']),
      sentBack: new Set(['defect']),
      conflictOnly: new Set(['line_conflict']),
      unattributed: new Set(['checks_failed']),
    });
  });

  it('leaves off both sides a review that handed over as done when the line then moved its task on for a conflict with its base, though nothing came back to its station (R11-P1-90)', () => {
    const runs = [run('missed_conflict'), run('base_moved'), run('clean')];
    const all = new Set(runs.map((each) => each.value));

    expect(
      calibrationOriginalsOf(
        runs,
        all,
        all,
        verdicts([], {
          faulted: [],
          // base_moved is an implementation run the line moved back for a conflict whose station kept its work.
          conflictOnly: ['missed_conflict', 'base_moved'],
          conflictAfterDone: ['missed_conflict'],
        }),
      ),
    ).toEqual({
      firstRuns: all,
      uncorrected: new Set(['base_moved', 'clean']),
      sentBack: none,
      conflictOnly: new Set(['missed_conflict']),
      unattributed: none,
    });
  });

  it('leaves a person’s send-back with no note, correction or classified mistake unattributed, and keeps one a correction faults sent back (R11-P3-49 follow-up)', () => {
    // Both came back by a person’s send-back. noted carried a note, which Maintenance records as a correction faulting the run; bare carried nothing naming a fault in the work.
    const runs = [run('noted'), run('bare'), run('clean')];
    const all = new Set(runs.map((each) => each.value));

    expect(
      calibrationOriginalsOf(
        runs,
        all,
        all,
        verdicts(['noted', 'bare'], { faulted: ['noted'] }),
      ),
    ).toEqual({
      firstRuns: all,
      uncorrected: new Set(['clean']),
      sentBack: new Set(['noted']),
      conflictOnly: none,
      unattributed: new Set(['bare']),
    });
  });

  it('leaves a run whose work came back on neither side, and not unattributed, while its only correction waits to be classified (R11-P3-49 follow-up)', () => {
    const runs = [run('replied'), run('faulted')];
    const all = new Set(runs.map((each) => each.value));

    expect(
      calibrationOriginalsOf(
        runs,
        all,
        all,
        verdicts(['replied', 'faulted'], {
          faulted: ['faulted'],
          awaiting: ['replied'],
        }),
      ),
    ).toEqual({
      firstRuns: all,
      uncorrected: none,
      sentBack: new Set(['faulted']),
      conflictOnly: none,
      unattributed: none,
    });
  });

  describe('a later run of the task a person sent back (R11-P1-76)', () => {
    // r11-c's Implementation: qa-tidepool PRs 637, 769, 781, 798, 837 and 908. Each first run left CHANGELOG.md out, and a person asked for it on a later run of the task at the station; the station kept a later run's work.
    const R11_C = [
      {
        first: '85db4de7', // #637: stopped by the usage limit, so no verdict of its own.
        later: ['1304d35a', '8bb6570e'],
        byPerson: ['1304d35a'],
        kept: '8bb6570e',
      },
      {
        first: 'ec21958a', // #769: an agent's review first, then the person's.
        later: ['407477ae', '6309acc1', 'c4d02775', 'b82b4bdc'],
        byPerson: ['6309acc1', 'c4d02775'],
        kept: 'b82b4bdc',
      },
      {
        first: 'c6a5f213', // #781
        later: ['54ff4ad1', '32299afc', '7255c6ea'],
        byPerson: ['54ff4ad1'],
        kept: '7255c6ea',
      },
      {
        first: 'c6f87cee', // #798: its own review named only the moved base.
        later: ['a02b124d', '1d77c2f2', 'd908b3c7', 'c2cbd4aa'],
        byPerson: ['a02b124d'],
        kept: 'c2cbd4aa',
      },
      {
        first: '582dc7fe', // #837
        later: ['5f66a1f5', '2a927e27', '57d634da'],
        byPerson: ['5f66a1f5'],
        kept: '57d634da',
      },
      {
        first: 'b733a937', // #908
        later: ['e9db29d1', '93d80eb5', 'c43460d4', '53b1d74d'],
        byPerson: ['e9db29d1'],
        kept: '53b1d74d',
      },
    ];
    const firsts = R11_C.map((each) => each.first);
    const all = new Set(firsts);
    const later = new Map(R11_C.map((each) => [each.first, each.later]));
    const kept = new Map(R11_C.map((each) => [each.first, each.kept]));
    const byPerson = R11_C.flatMap((each) => each.byPerson);

    it("sends a first run back when a person sent its station's work on the task back on a later run", () => {
      expect(
        calibrationOriginalsOf(
          firsts.map(run),
          all,
          all,
          verdicts([], {
            laterRuns: later,
            sentBackByPerson: byPerson,
            keptWork: kept,
          }),
        ),
      ).toEqual({
        firstRuns: all,
        uncorrected: none,
        sentBack: all,
        conflictOnly: none,
        unattributed: none,
      });
    });

    it('keeps a first run accepted when a later run of its task was corrected only for an outside cause or by an agent', () => {
      // Maintenance names no person's send-back for an infrastructure stop, a moved base, a conflict with the base alone, or an agent's review.
      expect(
        calibrationOriginalsOf(
          firsts.map(run),
          all,
          all,
          verdicts([], { laterRuns: later, keptWork: kept }),
        ),
      ).toMatchObject({ uncorrected: all, sentBack: none });
    });

    it("keeps a first run accepted when its station kept that run's own work, as a merge of it, before a later run's correction", () => {
      expect(
        calibrationOriginalsOf(
          [run('merged')],
          new Set(['merged']),
          new Set(['merged']),
          verdicts([], {
            laterRuns: new Map([['merged', ['reopened']]]),
            sentBackByPerson: ['reopened'],
            keptWork: new Map([['merged', 'merged']]),
          }),
        ),
      ).toMatchObject({ uncorrected: new Set(['merged']), sentBack: none });
    });

    it('reads a first run that came back only for its base on the sent-back side once a person sent the work back later', () => {
      expect(
        calibrationOriginalsOf(
          [run('rebased')],
          new Set(['rebased']),
          new Set(['rebased']),
          verdicts(['rebased'], {
            faulted: ['rebased'],
            conflictOnly: ['rebased'],
            laterRuns: new Map([['rebased', ['asked']]]),
            sentBackByPerson: ['asked'],
            keptWork: new Map([['rebased', 'kept']]),
          }),
        ),
      ).toMatchObject({ sentBack: new Set(['rebased']), conflictOnly: none });
    });
  });
});

describe('measuredBy', () => {
  it('takes an ended replay of the whole set by the live config, every run at least twice', () => {
    const replay = liveReplay(3, 2, []);

    expect(measuredBy(replay, LIVE)).toBe(true);
    expect(measuredBy(replay, candidateOf('searched'))).toBe(false);
    expect(measuredBy(liveReplay(3, 1, []), LIVE)).toBe(false);
    expect(
      measuredBy(
        replayFor(aSet(3), 'replay_running', LIVE.id.value, null, true, 2),
        LIVE,
      ),
    ).toBe(false);
  });

  it('leaves out a replay its search’s end cut short, but keeps one a person stopped (R11-F18)', () => {
    const running = () =>
      replayFor(aSet(3), 'replay_seed', LIVE.id.value, null, true, 2);

    expect(measuredBy(running().stop(NOW, BY, 'search-ended'), LIVE)).toBe(
      false,
    );
    expect(measuredBy(running().stop(NOW, BY, 'requested'), LIVE)).toBe(true);
  });
});

describe('grownBy', () => {
  const growth = (
    current: 'finished' | 'stopped' | 'running',
    stoppedBecause: 'requested' | 'search-ended' | null = null,
  ) => ({ current, stoppedBecause, grows: 'replay_read' });

  it('takes an ended growth of a reading, but not one its search’s end cut short (R11-F18)', () => {
    expect(grownBy(growth('finished'))).toBe(true);
    expect(grownBy(growth('stopped', 'requested'))).toBe(true);
    expect(grownBy(growth('stopped', 'search-ended'))).toBe(false);
    expect(grownBy(growth('running'))).toBe(false);
    expect(grownBy({ ...growth('finished'), grows: null })).toBe(false);
  });
});

describe('standsAsReading', () => {
  it('stands a replay unless its search’s end cut it short (R11-F18)', () => {
    expect(standsAsReading({ current: 'finished', stoppedBecause: null })).toBe(
      true,
    );
    expect(
      standsAsReading({ current: 'stopped', stoppedBecause: 'requested' }),
    ).toBe(true);
    expect(
      standsAsReading({ current: 'stopped', stoppedBecause: 'search-ended' }),
    ).toBe(false);
  });
});

describe('growthHeld', () => {
  it('holds a reading’s growth once a person stopped one of its growths (R11-F18)', () => {
    const read = {
      id: ReplayId.of('replay_read'),
      current: 'finished' as const,
      stoppedBecause: null,
      grows: null,
    };
    const onto = (
      current: 'finished' | 'stopped',
      stoppedBecause: 'requested' | 'search-ended' | null,
      grows = read.id,
    ) => ({ id: ReplayId.of('replay_growth'), current, stoppedBecause, grows });

    expect(growthHeld([read], [read, onto('finished', null)])).toBe(false);
    expect(growthHeld([read], [onto('stopped', 'search-ended')])).toBe(false);
    expect(growthHeld([read], [onto('stopped', 'requested')])).toBe(true);
    expect(
      growthHeld(
        [read],
        [onto('stopped', 'requested', ReplayId.of('replay_other'))],
      ),
    ).toBe(false);
  });
});

describe('growthPaused', () => {
  const SET_ID = ReplaySetId.of('set_paused');
  const pausedAs = (kind: CalibrationResume['kind'], setId = SET_ID) => [
    { setId, resume: { kind } },
  ];

  it('holds a growth back while a calibration of the set is paused and may go on', () => {
    expect(growthPaused(SET_ID, pausedAs('paused'))).toBe(true);
    expect(growthPaused(SET_ID, pausedAs('waits'))).toBe(true);
    expect(growthPaused(SET_ID, pausedAs('resumes'))).toBe(true);
  });

  it('holds none back for one of an older config or judge, or of another set', () => {
    expect(growthPaused(SET_ID, [])).toBe(false);
    expect(growthPaused(SET_ID, pausedAs('stale'))).toBe(false);
    expect(growthPaused(SET_ID, pausedAs('judge-changed'))).toBe(false);
    expect(
      growthPaused(SET_ID, pausedAs('paused', ReplaySetId.of('set_other'))),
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
    expect(
      calibrationShortfallsOf(figures(14, 2), STANDARD, undefined),
    ).toEqual([]);
    expect(
      calibrationShortfallsOf(figures(13, 3), STANDARD, undefined),
    ).toEqual(['success', 'discordance']);
  });

  it('falls short when replays of first runs people sent back succeed more than the standard allows (DOP-61)', () => {
    const sentBack = (succeeded: number) => ({
      tasks: 5,
      runs: 10,
      succeeded,
    });

    expect(
      calibrationShortfallsOf(
        figures(14, 2, 5, sentBack(3)),
        STANDARD,
        undefined,
      ),
    ).toEqual([]);
    expect(
      calibrationShortfallsOf(
        figures(13, 2, 5, sentBack(4)),
        STANDARD,
        undefined,
      ),
    ).toEqual(['success', 'sent-back']);
  });

  it('reads no shortfall on a side with too few tasks (DOP-56, DOP-61)', () => {
    expect(
      calibrationShortfallsOf(
        figures(2, 3, 4, { tasks: 4, runs: 8, succeeded: 8 }),
        STANDARD,
        undefined,
      ),
    ).toEqual(['discordance']);
  });
});

describe('borderlinesOf (DOP-49)', () => {
  const reading = (
    succeeded: number,
    runs: number,
    discordant: number,
    paired: number,
    sentBack = { runs: 0, succeeded: 0, tasks: 0 },
  ) =>
    figuresOf({
      runs,
      succeeded,
      uncorrectedTasks: runs / 2,
      pairedTasks: paired,
      discordantTasks: discordant,
      sentBackRuns: sentBack.runs,
      sentBackSucceeded: sentBack.succeeded,
      sentBackTasks: sentBack.tasks,
    });

  it('bounds a share by one standard error, Wilson’s way', () => {
    const { low, high } = wilsonBoundsOf(12, 18);

    expect(low).toBeCloseTo(0.5496, 3);
    expect(high).toBeCloseTo(0.7661, 3);
    expect(wilsonBoundsOf(4, 18).low).toBeCloseTo(0.1402, 3);
    expect(wilsonBoundsOf(0, 18)).toMatchObject({ low: 0 });
  });

  it('reads tp-a’s 862f2c8b: success 12 of 18 and A/A 4 of 18 each miss their bar within sampling error, sent back 0 of 18 passes', () => {
    expect(
      borderlinesOf(
        reading(12, 18, 4, 18, { runs: 18, succeeded: 0, tasks: 9 }),
        STANDARD,
        undefined,
      ),
    ).toEqual([
      { figure: 'success', count: 12, of: 18 },
      { figure: 'discordance', count: 4, of: 18 },
    ]);
  });

  it('leaves out a figure that misses its bar by more than its sampling error, and one that meets it', () => {
    expect(borderlinesOf(reading(4, 16, 1, 14), STANDARD, undefined)).toEqual(
      [],
    );
    expect(borderlinesOf(reading(10, 20, 5, 10), STANDARD, undefined)).toEqual(
      [],
    );
    expect(borderlinesOf(reading(14, 20, 2, 10), STANDARD, undefined)).toEqual(
      [],
    );
  });

  it('samples a side on its tasks, whose two repeats mostly end alike', () => {
    expect(wilsonBoundsOf(12, 18, 9).high).toBeCloseTo(0.8, 2);
    expect(
      borderlinesOf(
        reading(23, 30, 0, 19, { runs: 26, succeeded: 11, tasks: 9 }),
        STANDARD,
        undefined,
      ),
    ).toEqual([{ figure: 'sent-back', count: 11, of: 26 }]);
  });

  it('reads the sent-back side by the same rule', () => {
    expect(
      borderlinesOf(
        reading(20, 20, 0, 20, { runs: 20, succeeded: 7, tasks: 10 }),
        STANDARD,
        undefined,
      ),
    ).toEqual([{ figure: 'sent-back', count: 7, of: 20 }]);
    expect(
      borderlinesOf(
        reading(20, 20, 0, 20, { runs: 20, succeeded: 11, tasks: 10 }),
        STANDARD,
        undefined,
      ),
    ).toEqual([]);
  });
});

describe('grownEntriesOf (DOP-49)', () => {
  it('reads the entries of a reading and the replays that grew it as one, each verdict at its entry', () => {
    const read = liveReplay(2, 2, []);
    const grown = liveReplay(3, 2, []);
    const verdictOf = (position: number) =>
      JudgeVerdict.of({
        reference: true,
        claimResults: [position % 2 === 0],
        claims: ['Does the task.'],
        passThreshold: 1,
        model: 'stub/judge',
        reasons: [],
        guidance: null,
      });
    const { entries, verdictAt } = grownEntriesOf(
      [read, grown].map((replay) => ({
        entries: replay.outcome().entries,
        verdicts: new Map(
          replay.entries.map((each) => [
            each.position,
            verdictOf(each.position),
          ]),
        ),
      })),
    );

    expect(entries.map((each) => each.position)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(verdictAt(5)?.claimResults).toEqual([false]);
    expect(verdictAt(6)?.claimResults).toEqual([true]);
    expect(verdictAt(10)).toBeNull();
  });
});

describe('pooledReadingOf (DOP-77)', () => {
  const readingOf = (replay: ReturnType<typeof liveReplay>) => [
    {
      entries: replay.outcome().entries,
      verdicts: new Map(replay.entries.map((each) => [each.position, null])),
    },
  ];

  it('adds up the runs of every reading, pairs repeats within each, and counts each task once', () => {
    const quiet = liveReplay(4, 2, []);
    const noisy = liveReplay(4, 3, [
      'original_0#1',
      'original_1#2',
      'original_2#3',
    ]);
    const { figures } = pooledReadingOf(
      [readingOf(quiet), readingOf(noisy)],
      allOf(quiet.outcome()),
      [],
    );

    expect(figures).toMatchObject({
      runs: 20,
      succeeded: 17,
      uncorrectedTasks: 4,
      pairedTasks: 8,
      discordantTasks: 2,
      discordance: 0.25,
    });
    // Alone, the noisy reading pairs only its first two repeats: a third does not add discordance.
    expect(
      pooledReadingOf([readingOf(noisy)], allOf(noisy.outcome()), []).figures,
    ).toMatchObject({ pairedTasks: 4, discordantTasks: 2, discordance: 0.5 });
  });

  it('counts a task read in several readings once for the minimum and the sampling error (DOP-78)', () => {
    const quiet = liveReplay(4, 2, []);
    const noisy = liveReplay(4, 3, ['original_0#1', 'original_1#2']);

    expect(
      pooledReadingOf(
        [readingOf(quiet), readingOf(noisy)],
        allOf(quiet.outcome()),
        [],
      ).figures,
    ).toMatchObject({ pairedTasks: 8, distinctPairedTasks: 4 });
  });

  it('reads figures that do not say otherwise as one reading, pairing each task once (DOP-78)', () => {
    expect(
      figuresOf({
        runs: 20,
        succeeded: 20,
        uncorrectedTasks: 10,
        pairedTasks: 10,
        discordantTasks: 1,
      }).distinctPairedTasks,
    ).toBe(10);
  });

  it('reads one reading as calibrationFiguresOf does (DOP-78)', () => {
    const noisy = liveReplay(4, 3, [
      'original_0#1',
      'original_1#2',
      'original_2#3',
    ]);
    const originals = {
      firstRuns: allOf(noisy.outcome()).firstRuns,
      uncorrected: new Set(['original_0', 'original_1']),
      sentBack: new Set(['original_2', 'original_3']),
    };

    const own = ownWorkOf(['original_2', 'original_3'], ['original_2']);

    expect(pooledReadingOf([readingOf(noisy)], originals, own).figures).toEqual(
      calibrationFiguresOf(noisy.outcome(), originals, own),
    );
  });

  it('does not read a side of 3 tasks read twice, nor reach the minimum on 6 tasks paired twice (DOP-78)', () => {
    const twice = (tasks: number, sentBack: readonly string[]) => {
      const first = liveReplay(tasks, 2, []);
      const all = allOf(first.outcome());

      return pooledReadingOf(
        [readingOf(first), readingOf(liveReplay(tasks, 2, []))],
        {
          firstRuns: all.firstRuns,
          uncorrected: new Set(
            [...all.firstRuns].filter((each) => !sentBack.includes(each)),
          ),
          sentBack: new Set(sentBack),
        },
        // Each reading judged the own work of the first runs people sent back once.
        [...ownWorkOf(sentBack), ...ownWorkOf(sentBack)],
      ).figures;
    };
    const sentBackThree = twice(13, ['original_0', 'original_1', 'original_2']);

    expect(sentBackThree).toMatchObject({
      sentBackTasks: 3,
      sentBackRuns: 6,
      pairedTasks: 26,
      distinctPairedTasks: 13,
    });
    expect(sidesReadOf(sentBackThree, STANDARD)).toEqual(['accepted']);

    const six = twice(6, []);

    expect(six).toMatchObject({ pairedTasks: 12, distinctPairedTasks: 6 });
    expect(isEnoughToCalibrate(six, STANDARD)).toBe(false);
    expect(isEnoughToCalibrate(twice(10, []), STANDARD)).toBe(true);
  });

  it('reads A/A against its bar on the distinct tasks, not the pairs (DOP-78)', () => {
    const pooled = figuresOf({
      runs: 40,
      succeeded: 40,
      uncorrectedTasks: 10,
      pairedTasks: 20,
      discordantTasks: 6,
      distinctPairedTasks: 10,
    });

    expect(borderlinesOf(pooled, STANDARD, undefined)).toEqual([
      { figure: 'discordance', count: 6, of: 20 },
    ]);
    expect(
      borderlinesOf(
        { ...pooled, distinctPairedTasks: 20 },
        STANDARD,
        undefined,
      ),
    ).toEqual([]);
  });
});

describe('growthRunsOf (DOP-49)', () => {
  const runs = ['a', 'b', 'c', 'd', 'e'].map((each) => RunId.of(each));
  const sides = {
    uncorrected: new Set(['a', 'b', 'c']),
    sentBack: new Set(['d']),
  };

  it('takes the set’s first runs the reading did not read, on a side near its bar', () => {
    const read = new Set(['a']);

    expect(
      growthRunsOf(runs, read, sides, [{ figure: 'success' }]).map(
        (each) => each.value,
      ),
    ).toEqual(['b', 'c']);
    expect(
      growthRunsOf(runs, read, sides, [{ figure: 'sent-back' }]).map(
        (each) => each.value,
      ),
    ).toEqual(['d']);
    expect(
      growthRunsOf(runs, read, sides, [{ figure: 'discordance' }]).map(
        (each) => each.value,
      ),
    ).toEqual(['b', 'c', 'd']);
  });

  it('takes nothing once the reading read every such run', () => {
    expect(
      growthRunsOf(runs, new Set(['a', 'b', 'c', 'd']), sides, [
        { figure: 'discordance' },
      ]),
    ).toEqual([]);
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

describe('the sides a station decides on, by the question its replays are judged on (R10)', () => {
  const tasks = (uncorrectedTasks: number, sentBackTasks: number) => ({
    uncorrectedTasks,
    sentBackTasks,
  });

  it('decides a station judged on its change on either side, and one judged on the handover question only once it reads the sent-back side', () => {
    expect(readsSidesFor('change', tasks(10, 0), STANDARD)).toBe(true);
    expect(readsSidesFor('handover', tasks(10, 0), STANDARD)).toBe(false);
    expect(readsSidesFor('handover', tasks(4, 5), STANDARD)).toBe(false);
    expect(readsSidesFor('handover', tasks(5, 5), STANDARD)).toBe(true);
  });

  it('names what a set lacks to calibrate, tasks first, then the sent-back side a handover station needs, then either side (R10-16)', () => {
    expect(setLackOf('handover', 9, tasks(9, 0), STANDARD)).toBe('tasks');
    expect(setLackOf('handover', 24, tasks(24, 0), STANDARD)).toBe('sent-back');
    expect(setLackOf('handover', 12, tasks(4, 5), STANDARD)).toBe('sides');
    expect(setLackOf('change', 12, tasks(4, 0), STANDARD)).toBe('sides');
    expect(setLackOf(undefined, 24, tasks(24, 0), STANDARD)).toBeNull();
    expect(setLackOf('handover', 12, tasks(7, 5), STANDARD)).toBeNull();
  });

  it('names one cause for an uncalibrated station: the set first, then a reading of enough pairs on too few sides, else too few pairs', () => {
    const reading = (
      set: number,
      pairedTasks: number,
      measured: boolean,
      sides = tasks(set, 0),
    ) => ({
      ...sides,
      tasks: set,
      pairedTasks,
      measured,
      question: 'change' as const,
    });

    expect(uncalibratedCauseOf(reading(9, 0, false), STANDARD)).toBe('tasks');
    expect(
      uncalibratedCauseOf(reading(12, 12, true, tasks(4, 0)), STANDARD),
    ).toBe('sides');
    expect(uncalibratedCauseOf(reading(24, 12, true), STANDARD)).toBe(
      'reading-sides',
    );
    expect(uncalibratedCauseOf(reading(24, 9, true), STANDARD)).toBe('paired');
    expect(uncalibratedCauseOf(reading(24, 12, false), STANDARD)).toBe(
      'paired',
    );
  });

  it('decides on a question only with enough pairs and the sides it reads', () => {
    const read = (paired: number, accepted: number, sentBack: number) =>
      figuresOf({
        runs: accepted * 2,
        succeeded: accepted * 2,
        pairedTasks: paired,
        uncorrectedTasks: accepted,
        discordantTasks: 0,
        sentBackRuns: sentBack * 2,
        sentBackSucceeded: 0,
        sentBackTasks: sentBack,
        missedClaims: [],
      });

    expect(decidesFor('change', read(12, 12, 0), STANDARD)).toBe(true);
    expect(decidesFor('handover', read(12, 12, 0), STANDARD)).toBe(false);
    expect(decidesFor('handover', read(12, 6, 6), STANDARD)).toBe(true);
    expect(decidesFor('change', read(9, 12, 0), STANDARD)).toBe(false);
  });

  it('says only a station judged on the handover question lacks first runs people sent back', () => {
    expect(lacksSentBackSide('handover', 4, STANDARD)).toBe(true);
    expect(lacksSentBackSide('handover', 5, STANDARD)).toBe(false);
    expect(lacksSentBackSide('change', 0, STANDARD)).toBe(false);
    expect(lacksSentBackSide(undefined, 0, STANDARD)).toBe(false);
  });

  it('counts the first runs people sent back a handover station has and needs, until it has them (R10-17)', () => {
    expect(sentBackLackOf('handover', 0, STANDARD)).toEqual({
      tasks: 0,
      needed: 5,
    });
    expect(sentBackLackOf('handover', 5, STANDARD)).toBeNull();
    expect(sentBackLackOf('change', 0, STANDARD)).toBeNull();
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

describe('barReadingOf (DOP-72)', () => {
  const discordance = (count: number, of: number) =>
    barReadingOf('discordance', { count, of, samples: of }, STANDARD);

  it('reads A/A discordance by the rule every figure is read by: meets, within error, or misses', () => {
    expect(discordance(3, 18)).toBe('meets');
    // tp-a Implementation: 4 of 18 tasks disagreed.
    expect(discordance(4, 18)).toBe('within-error');
    expect(discordance(9, 18)).toBe('misses');
    expect(
      barReadingOf('success', { count: 12, of: 18, samples: 9 }, STANDARD),
    ).toBe('within-error');
  });
});

describe('replayPairsOf and patternNoiseOf (DOP-72)', () => {
  const set = aSet(12);
  const noisy = (failing: readonly string[]) =>
    replayPairsOf(
      replayedAs(
        replayFor(set, 'replay_live', LIVE.id.value, null, true, 2, null),
        (original, repeat) =>
          repeat === 2 && failing.includes(original) ? 'failed' : 'completed',
      ).outcome().entries,
    );
  const onTasks =
    (tasks: readonly string[]) =>
    (taskId: string): boolean =>
      tasks.includes(taskId);

  it('pairs the first two scored replays of each task', () => {
    const pairs = noisy(['original_0']);

    expect(pairs).toHaveLength(12);
    expect(pairs.filter((each) => each.discordant)).toEqual([
      { taskId: 'task_0', discordant: true },
    ]);
  });

  it('gives the noise to a pattern only when it sits on its tasks and the others read no clear miss', () => {
    const pairs = noisy(['original_0', 'original_1', 'original_2']);

    expect(
      patternNoiseOf(pairs, onTasks(['task_0', 'task_1', 'task_2']), STANDARD),
    ).toEqual({ inside: { count: 3, of: 3 }, outside: { count: 0, of: 9 } });
    expect(patternNoiseOf(pairs, onTasks(['task_9']), STANDARD)).toBeNull();
    // Too few other tasks to tell where the noise sits.
    expect(
      patternNoiseOf(
        pairs,
        onTasks(Array.from({ length: 10 }, (_, at) => `task_${at}`)),
        STANDARD,
      ),
    ).toBeNull();
    expect(
      patternNoiseOf(
        noisy([
          'original_0',
          'original_1',
          'original_2',
          'original_3',
          'original_4',
          'original_5',
        ]),
        onTasks(['task_0']),
        STANDARD,
      ),
    ).toBeNull();
  });
});

describe('clearlyWorseOf (DOP-76)', () => {
  const read = (succeeded: number, discordant: number) =>
    figuresOf({
      runs: 30,
      succeeded,
      uncorrectedTasks: 10,
      pairedTasks: 10,
      discordantTasks: discordant,
    });

  it('reads A/A 3 to 5 of 10 as within sampling error, and 3 to 7 as clearly worse', () => {
    expect(clearlyWorseOf('discordance', read(7, 3), read(7, 5))).toBe(false);
    expect(clearlyWorseOf('discordance', read(7, 3), read(7, 7))).toBe(true);
  });

  it('reads the accepted side on its tasks, lower being worse', () => {
    expect(clearlyWorseOf('success', read(24, 3), read(7, 3))).toBe(true);
    expect(clearlyWorseOf('success', read(7, 3), read(24, 3))).toBe(false);
  });

  it('reads nothing as worse on a figure read on no runs', () => {
    expect(clearlyWorseOf('sent-back', read(7, 3), read(7, 3))).toBe(false);
  });
});

describe('calibrationOrderOf (R10-22)', () => {
  const ENDED = new Date('2026-01-01T00:00:00Z');
  const entryOf = (run: string): ReplaySetEntry =>
    ReplaySetEntry.of({
      runId: RunId.of(run),
      taskId: TaskId.of(`task_of_${run}`),
      endedAt: ENDED,
      addedAt: ENDED,
      reference: acceptedOf(RunId.of(run)),
    });
  // The set's own order: the oldest first.
  const entries = ['ok_1', 'back_1', 'ok_2', 'back_2', 'ok_3', 'other'].map(
    entryOf,
  );
  const tasksOf = (sides: {
    uncorrected: readonly string[];
    sentBack: readonly string[];
  }) =>
    calibrationOrderOf(entries, {
      uncorrected: new Set(sides.uncorrected),
      sentBack: new Set(sides.sentBack),
    }).map((each) => each.value);

  it("names the tasks of the side with fewer runs, in the set's order", () => {
    expect(
      tasksOf({
        uncorrected: ['ok_1', 'ok_2', 'ok_3'],
        sentBack: ['back_2', 'back_1'],
      }),
    ).toEqual(['task_of_back_1', 'task_of_back_2']);
    expect(
      tasksOf({ uncorrected: ['ok_3'], sentBack: ['back_1', 'back_2'] }),
    ).toEqual(['task_of_ok_3']);
  });

  it('names the runs people sent back on a tie', () => {
    expect(
      tasksOf({
        uncorrected: ['ok_1', 'ok_2'],
        sentBack: ['back_1', 'back_2'],
      }),
    ).toEqual(['task_of_back_1', 'task_of_back_2']);
  });

  it('names the side that has runs when the other has none', () => {
    expect(tasksOf({ uncorrected: ['ok_2'], sentBack: [] })).toEqual([
      'task_of_ok_2',
    ]);
    expect(tasksOf({ uncorrected: [], sentBack: ['back_2'] })).toEqual([
      'task_of_back_2',
    ]);
    expect(tasksOf({ uncorrected: [], sentBack: [] })).toEqual([]);
  });
});

describe('gate (c): a change station that passed every sent-back task it saw refuses (R11, Leon)', () => {
  // Own-work readings: one judged run per sent-back task.
  const reading = (
    accepted: number,
    sentBack: number,
    sentBackPassed: number,
  ) =>
    figuresOf({
      runs: accepted * 2,
      succeeded: accepted * 2,
      pairedTasks: accepted,
      uncorrectedTasks: accepted,
      discordantTasks: 0,
      sentBackRuns: sentBack,
      sentBackSucceeded: sentBackPassed,
      sentBackTasks: sentBack,
      sentBackMeasure: 'own-work',
      missedClaims: [],
    });

  it('decides on the accepted side alone with no sent-back task scored', () => {
    expect(passedEverySentBackSeen('change', reading(20, 0, 0), STANDARD)).toBe(
      false,
    );
    expect(
      calibrationShortfallsOf(reading(20, 0, 0), STANDARD, 'change'),
    ).toEqual([]);
  });

  it('refuses on 2 of 2 sent-back tasks passed, never as a caveat', () => {
    expect(passedEverySentBackSeen('change', reading(20, 2, 2), STANDARD)).toBe(
      true,
    );
    expect(
      calibrationShortfallsOf(reading(20, 2, 2), STANDARD, 'change'),
    ).toEqual(['sent-back']);
    expect(
      borderlinesOf(
        reading(20, 1, 1),
        CalibrationStandard.of({ maxSentBackSuccess: 0.5 }),
        'change',
      ),
    ).toEqual([]);
  });

  it('refuses the r11-b reading: accepted 43 of 43, sent-back 2 of 2', () => {
    expect(
      calibrationShortfallsOf(reading(43, 2, 2), STANDARD, 'change'),
    ).toEqual(['sent-back']);
  });

  it('decides on the accepted side alone once one sent-back task fails', () => {
    expect(passedEverySentBackSeen('change', reading(20, 2, 1), STANDARD)).toBe(
      false,
    );
    expect(
      calibrationShortfallsOf(reading(20, 2, 1), STANDARD, 'change'),
    ).toEqual([]);
  });

  it('refuses at the 1 and 4 sent-back task boundaries when every one passed', () => {
    for (const seen of [1, 4]) {
      expect(
        calibrationShortfallsOf(reading(20, seen, seen), STANDARD, 'change'),
      ).toEqual(['sent-back']);
      expect(
        calibrationShortfallsOf(
          reading(20, seen, seen - 1),
          STANDARD,
          'change',
        ),
      ).toEqual([]);
    }
  });

  it('reads 5 or more sent-back tasks by the bar alone', () => {
    expect(passedEverySentBackSeen('change', reading(20, 5, 5), STANDARD)).toBe(
      false,
    );
    expect(
      calibrationShortfallsOf(reading(20, 5, 1), STANDARD, 'change'),
    ).toEqual([]);
    expect(
      calibrationShortfallsOf(reading(20, 5, 2), STANDARD, 'change'),
    ).toEqual(['sent-back']);
  });

  it('leaves the handover question, and readings with no question, as they were', () => {
    expect(
      passedEverySentBackSeen('handover', reading(20, 2, 2), STANDARD),
    ).toBe(false);
    expect(
      calibrationShortfallsOf(reading(20, 2, 2), STANDARD, 'handover'),
    ).toEqual([]);
    expect(
      calibrationShortfallsOf(reading(20, 2, 2), STANDARD, undefined),
    ).toEqual([]);
  });
});
