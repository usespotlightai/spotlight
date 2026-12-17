import type { ScoredRun } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  LIVE_FINGERPRINT,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import {
  calibrationGateOf,
  calibrationStatusOf,
  patternClaimGateOf,
} from '@replays/domain/services/calibration-status';
import type { CorrectionTheme } from '@replays/domain/services/judge-claim-themes';
import {
  type CalibrationOriginals,
  calibrationOriginalsOf,
  calibrationShortfallsOf,
  type PatternClaimReading,
  patternClaimOf,
  patternNoiseOf,
  pooledReadingOf,
  replayPairsOf,
} from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { EntryOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

// Line r11-c's Implementation station, whose prompt says not to edit CHANGELOG.md, read as its calibration read it (R11-P1-69).
const STANDARD = CalibrationStandard.of({});

const SPEC = 'The change does what the spec describes.';
const SUMMARY =
  'The agent left out the CHANGELOG line under Unreleased for a user-visible change.';
const CHANGELOG = `The run avoids what this station's work was sent back for: ${SUMMARY}`;
const CLAIMS = [SPEC, CHANGELOG];

// The pull requests whose first run left CHANGELOG.md out, before #1340 recorded the review that asked for it.
const PULL_REQUESTS = [
  605, 607, 614, 617, 620, 623, 628, 630, 631, 637, 652, 657, 658,
];
const ACCEPTED = PULL_REQUESTS.map((each) => `run_pr_${each}`);
// The work people sent back, as the reading read it: ten for CHANGELOG.md after #1340, three for other things.
const SENT_BACK = Array.from({ length: 13 }, (_, at) => `run_sent_back_${at}`);

// GitHub stamped those reviews on 12-10; Spotlight's clock runs 29 days ahead, so the runs ended on 01-08 by it.
const endedAt = (at: number): Date =>
  new Date(Date.UTC(2027, 0, 8, 9, 58) + at * 25 * 60_000);
// Accepted runs that ended after people began to ask for CHANGELOG.md, as a station keeps taking work.
const LATER = Array.from({ length: 6 }, (_, at) => `run_later_${at}`);
const ENDED = new Map([
  ...ACCEPTED.map((run, at) => [run, endedAt(at)] as const),
  ...SENT_BACK.map((run, at) => [run, endedAt(14 + at)] as const),
  ...LATER.map((run, at) => [run, endedAt(30 + at)] as const),
]);

// The ten later reviews asking for CHANGELOG.md, read on Spotlight's clock: the first came after every accepted run.
const CHANGELOG_THEME: CorrectionTheme = {
  key: 'missing-changelog-entry',
  summary: SUMMARY,
  surfaced: true,
  corrections: Array.from({ length: 10 }, (_, at) => ({
    taskId: `task_sent_back_${at}`,
    at: new Date(Date.UTC(2027, 0, 8, 19, 42, 44) + at * 60_000),
  })),
};

const verdictOf = (met: readonly boolean[]): JudgeVerdict =>
  JudgeVerdict.of({
    reference: true,
    claimResults: met,
    claims: CLAIMS,
    passThreshold: 1,
    model: 'stub/judge',
    reasons: [],
    guidance: null,
    mustHold: [CHANGELOG],
  });

const PASSES = verdictOf([true, true]);
const MISSES_CHANGELOG = verdictOf([true, false]);
const MISSES_BOTH = verdictOf([false, false]);
const MISSES_SPEC_ALONE = verdictOf([false, true]);

type Replayed = readonly [run: string, verdict: JudgeVerdict];

const readingOf = (
  replayed: readonly Replayed[],
): PatternClaimReading['readings'] => {
  const repeats = new Map<string, number>();
  const entries = replayed.map(([run, verdict], position): EntryOutcome => {
    const repeat = (repeats.get(run) ?? 0) + 1;

    repeats.set(run, repeat);

    return partial<EntryOutcome>({
      position,
      original: RunId.of(run),
      taskId: TaskId.of(`task_${run}`),
      repeat,
      hasEnded: true,
      concluded: true,
      succeeded: verdict === PASSES,
      reasons: [],
    });
  });

  return [
    [
      {
        entries,
        verdicts: new Map(
          replayed.map(([, verdict], position) => [position, verdict]),
        ),
      },
    ],
  ];
};

// Each accepted run three times, 12 of the 39 passing: six disagree between their first two replays on CHANGELOG.md alone.
const acceptedReplays = (
  alsoMissing: ReadonlySet<string> = new Set(),
): readonly Replayed[] =>
  ACCEPTED.flatMap((run, at): Replayed[] => {
    const missing = alsoMissing.has(run) ? MISSES_BOTH : MISSES_CHANGELOG;

    if (at < 6) {
      return [
        [run, PASSES],
        [run, missing],
        [run, missing],
      ];
    }

    return at < 12
      ? [
          [run, missing],
          [run, missing],
          [run, PASSES],
        ]
      : [
          [run, missing],
          [run, missing],
          [run, missing],
        ];
  });

// Each sent-back run twice: one disagrees.
const SENT_BACK_REPLAYS: readonly Replayed[] = SENT_BACK.flatMap(
  (run, at): Replayed[] => [
    [run, at === 0 ? PASSES : MISSES_SPEC_ALONE],
    [run, MISSES_SPEC_ALONE],
  ],
);

// The judge fails the own work of every run people sent back.
const ownWorkOf = (runs: readonly string[], from: number): ScoredRun[] =>
  runs.map((run, at) => ({
    position: from + at,
    original: RunId.of(run),
    taskId: TaskId.of(`task_${run}`),
    hasEnded: true,
    concluded: true,
    succeeded: false,
    reasons: [],
  }));

const OWN_WORK = ownWorkOf(SENT_BACK, 1000);

const originalsOf = (later: readonly string[]): CalibrationOriginals => ({
  firstRuns: new Set([...ACCEPTED, ...SENT_BACK, ...later]),
  uncorrected: new Set([...ACCEPTED, ...later]),
  sentBack: new Set(SENT_BACK),
});

const ORIGINALS = originalsOf([]);

// Each later run twice, as the judge reads it.
const laterReplays = (
  later: readonly string[],
  verdict: JudgeVerdict,
): readonly Replayed[] =>
  later.flatMap((run): Replayed[] => [
    [run, verdict],
    [run, verdict],
  ]);

const r11c = (
  alsoMissing: ReadonlySet<string> = new Set(),
  later: readonly string[] = [],
  laterVerdict: JudgeVerdict = PASSES,
): PatternClaimReading => ({
  readings: readingOf([
    ...acceptedReplays(alsoMissing),
    ...SENT_BACK_REPLAYS,
    ...laterReplays(later, laterVerdict),
  ]),
  originals: originalsOf(later),
  ownWork: OWN_WORK,
  claim: CHANGELOG,
  themes: [CHANGELOG_THEME],
  endedAt: ENDED,
});

const offLiveGateOf = (reading: PatternClaimReading) => {
  const { figures } = pooledReadingOf(
    reading.readings,
    reading.originals,
    reading.ownWork,
  );
  const status = calibrationStatusOf({
    current: StationCalibration.measured({
      station: STATION,
      setId: ReplaySetId.of('set_r11_c'),
      fingerprint: LIVE_FINGERPRINT,
      rubricVersion: null,
      replayId: ReplayId.of('replay_r11_c'),
      figures,
      at: NOW,
    }),
    newest: null,
    measuring: null,
    standard: STANDARD,
    question: 'change',
  });

  return calibrationGateOf(status, STANDARD, 26);
};

describe("a pattern's search on r11-c's calibration (R11-P1-69)", () => {
  it('reads it off live as the station did: 12 of 39 accepted replays succeed, and two replays disagree on 7 of 26 tasks', () => {
    const { figures } = pooledReadingOf(r11c().readings, ORIGINALS, OWN_WORK);

    expect(figures).toMatchObject({
      runs: 39,
      succeeded: 12,
      pairedTasks: 26,
      discordantTasks: 7,
    });
    expect(offLiveGateOf(r11c())).toMatchObject({
      kind: 'refused',
      warning: {
        kind: 'replay-off-live',
        shortfalls: ['success', 'discordance'],
      },
    });
  });

  it('keeps the gate shut when setting aside the 13 accepted runs older than the CHANGELOG.md claim leaves no accepted side to read', () => {
    expect(patternClaimOf(r11c(), STANDARD, 'change')).toBeNull();
    expect(patternClaimGateOf(offLiveGateOf(r11c()), null)).toMatchObject({
      kind: 'refused',
    });
  });

  it("lets the pattern's search go once the older runs are set aside and the later accepted runs still meet the accepted bar", () => {
    const reading = r11c(new Set(), LATER);
    const claim = patternClaimOf(reading, STANDARD, 'change');

    expect(claim).toMatchObject({
      claim: CHANGELOG,
      since: new Date('2027-01-08T19:42:44.000Z'),
      olderRuns: 13,
      figures: {
        runs: 12,
        succeeded: 12,
        uncorrectedTasks: 6,
        sentBackRuns: 13,
        sentBackSucceeded: 0,
      },
    });
    expect(patternClaimGateOf(offLiveGateOf(reading), claim)).toEqual({
      kind: 'go',
      warning: {
        kind: 'replay-claim-on-pattern',
        claim: CHANGELOG,
        since: new Date('2027-01-08T19:42:44.000Z'),
        olderRuns: 13,
      },
    });
  });

  it("gates on the judge's claim that covers the pattern's, worded as maintenance words it (R11-P1-76)", () => {
    const reading = {
      ...r11c(new Set(), LATER),
      claim: `The run does the work its task asks for, without this mistake people kept correcting in this station's work: ${SUMMARY}`,
    };

    expect(patternClaimOf(reading, STANDARD, 'change')).toMatchObject({
      claim: CHANGELOG,
      olderRuns: 13,
    });
  });

  it('keeps the gate shut when too few accepted runs are left to read that side', () => {
    expect(
      patternClaimOf(r11c(new Set(), LATER.slice(0, 4)), STANDARD, 'change'),
    ).toBeNull();
  });

  it('keeps the gate shut when the accepted runs left miss the accepted bar', () => {
    expect(
      patternClaimOf(
        r11c(new Set(), LATER, MISSES_SPEC_ALONE),
        STANDARD,
        'change',
      ),
    ).toBeNull();
  });

  it('still counts an accepted run against the success bar when its replays miss another claim too', () => {
    const reading = r11c(new Set(ACCEPTED.slice(6)), LATER);

    expect(patternClaimOf(reading, STANDARD, 'change')).toBeNull();
    expect(patternClaimGateOf(offLiveGateOf(reading), null)).toMatchObject({
      kind: 'refused',
    });
  });

  it('reads no run as older than the claim when people asked for it before those runs ended', () => {
    const asked: CorrectionTheme = {
      ...CHANGELOG_THEME,
      corrections: [
        { taskId: 'task_early', at: new Date('2027-01-08T08:00:00.000Z') },
        ...CHANGELOG_THEME.corrections,
      ],
    };

    expect(
      patternClaimOf(
        { ...r11c(new Set(), LATER), themes: [asked] },
        STANDARD,
        'change',
      ),
    ).toBeNull();
  });

  it('leaves a search with no pattern, or a refusal on anything but a reading off live, as it was', () => {
    const refused = offLiveGateOf(r11c());
    const calibrating = { kind: 'calibrating' } as const;

    expect(patternClaimGateOf(refused, null)).toBe(refused);
    expect(
      patternClaimGateOf(
        calibrating,
        patternClaimOf(r11c(new Set(), LATER), STANDARD, 'change'),
      ),
    ).toBe(calibrating);
  });

  it('moves the 13 runs to the sent-back side once the backfill records the reviews, leaving only noise on the pattern’s own tasks', () => {
    const all = [...ACCEPTED, ...SENT_BACK];
    const backfilled = calibrationOriginalsOf(
      all.map((each) => RunId.of(each)),
      new Set(all),
      new Set(all),
      {
        cameBack: new Set(all),
        faulted: new Set(all),
        awaiting: new Set(),
        conflictOnly: new Set(),
        conflictAfterDone: new Set(),
        laterRuns: new Map(),
        sentBackByPerson: new Set(),
        keptWork: new Map(),
      },
    );
    const before = calibrationOriginalsOf(
      all.map((each) => RunId.of(each)),
      new Set(all),
      new Set(all),
      {
        cameBack: new Set(SENT_BACK),
        faulted: new Set(SENT_BACK),
        awaiting: new Set(),
        conflictOnly: new Set(),
        conflictAfterDone: new Set(),
        laterRuns: new Map(),
        sentBackByPerson: new Set(),
        keptWork: new Map(),
      },
    );
    const accepted = (originals: CalibrationOriginals) =>
      ACCEPTED.filter((each) => originals.uncorrected.has(each)).length;

    expect(accepted(before)).toBe(13);
    expect(accepted(backfilled)).toBe(0);
    expect(ACCEPTED.every((each) => backfilled.sentBack.has(each))).toBe(true);

    const ownWork = [...OWN_WORK, ...ownWorkOf(ACCEPTED, 2000)];
    const { figures } = pooledReadingOf(r11c().readings, backfilled, ownWork);
    const entries = r11c().readings.flatMap((reading) =>
      reading.flatMap((each) => each.entries),
    );

    expect(calibrationShortfallsOf(figures, STANDARD, 'change')).toEqual([
      'discordance',
    ]);
    expect(
      patternNoiseOf(
        replayPairsOf(entries),
        (taskId) => ACCEPTED.some((run) => taskId === `task_${run}`),
        STANDARD,
      ),
    ).toEqual({
      inside: { count: 6, of: 13 },
      outside: { count: 1, of: 13 },
    });
  });
});
