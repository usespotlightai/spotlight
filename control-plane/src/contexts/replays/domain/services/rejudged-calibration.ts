import type { ScoredRun } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import {
  type CalibrationFigures,
  type CalibrationOriginals,
  type CalibrationShortfall,
  calibrationFiguresOf,
  calibrationShortfallsOf,
  clearlyWorseOf,
  sidesReadOf,
} from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { EntryReasonCode } from '@replays/domain/value-objects/entry-reason';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import {
  claimsHold,
  mustHoldAt,
} from '@shared-kernel/domain/value-objects/claim-share';

// The judge's marks of the added claims on one replayed run; null where the judging failed.
export interface AddedMarks {
  readonly results: readonly boolean[];
  readonly inapplicable: readonly number[];
}

export interface ClaimSetChange {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  // The claims that must hold once changed, among the kept and the added ones.
  readonly mustHold: readonly string[];
  // Read only the runs marked on the proposal's added claims, so every part of it reads the same runs.
  readonly onMarkedRuns?: boolean;
  // Claims reworded: each is removed and its rewrite added, so their results are told apart.
  readonly tightened?: readonly {
    readonly claim: string;
    readonly rewrite: string;
  }[];
}

// A run failed for this whatever the judge says.
const FAILS_WITHOUT_THE_JUDGE: readonly EntryReasonCode[] = [
  'run-failed',
  'asked-a-person',
  'check-failed',
];

// Whether a run passes the candidate claims: its verdict without the removed claims, with the added marks, and the candidate's must-hold claims.
export const passesWith = (
  verdict: JudgeVerdict,
  change: ClaimSetChange,
  marks: AddedMarks | null,
): boolean => {
  const kept = verdict.claims.flatMap((claim, at) =>
    change.removed.includes(claim)
      ? []
      : [
          {
            claim,
            met: itemAt(verdict.claimResults, at) === true,
            applies: !verdict.inapplicable.includes(at),
          },
        ],
  );
  const added = marks
    ? change.added.map((claim, at) => ({
        claim,
        met: itemAt(marks.results, at) === true,
        applies: !marks.inapplicable.includes(at),
      }))
    : [];
  const all = [...kept, ...added];

  return (
    verdict.reference &&
    claimsHold(
      {
        results: all.map((each) => each.met),
        inapplicable: all.flatMap((each, at) => (each.applies ? [] : [at])),
        mustHold: mustHoldAt(
          all.map((each) => each.claim),
          change.mustHold,
        ),
      },
      verdict.passThreshold,
    )
  );
};

// The outcome of a run judged with the claims: a run that failed apart from the judge stays failed, and one whose added claims could not be marked tells nothing on either reading.
const rejudgedEntry = <Run extends ScoredRun>(
  entry: Run,
  verdict: JudgeVerdict | null,
  change: ClaimSetChange,
  marks: AddedMarks | null | undefined,
  apply: boolean,
): Run => {
  if (entry.succeeded === null || !verdict) {
    return entry;
  }
  if ((change.added.length > 0 || change.onMarkedRuns) && !marks) {
    return { ...entry, succeeded: null };
  }
  if (
    entry.reasons.some((each) => FAILS_WITHOUT_THE_JUDGE.includes(each.code))
  ) {
    return { ...entry, succeeded: false };
  }

  return {
    ...entry,
    succeeded: apply
      ? passesWith(verdict, change, marks ?? null)
      : verdict.passes,
  };
};

export interface RejudgedReading {
  readonly before: CalibrationFigures;
  readonly after: CalibrationFigures;
}

// The calibration a replay reads with the station's claims and with the candidate claims, on the same first runs.
// The own work of first runs people sent back is read at positions of its own, after the replay's entries, and marked there too.
export const rejudgedReadingOf = (
  replay: Pick<ReplayOutcome, 'entries'>,
  originals: CalibrationOriginals,
  ownWork: readonly ScoredRun[],
  verdictAt: (position: number) => JudgeVerdict | null,
  change: ClaimSetChange,
  marksAt: (position: number) => AddedMarks | null | undefined,
): RejudgedReading => {
  const rejudged = <Run extends ScoredRun>(
    runs: readonly Run[],
    apply: boolean,
  ): Run[] =>
    runs.map((each) =>
      rejudgedEntry(
        each,
        verdictAt(each.position),
        change,
        marksAt(each.position),
        apply,
      ),
    );
  const figures = (apply: boolean): CalibrationFigures =>
    calibrationFiguresOf(
      { entries: rejudged(replay.entries, apply) },
      originals,
      rejudged(ownWork, apply),
      apply ? () => null : verdictAt,
    );

  return { before: figures(false), after: figures(true) };
};

export interface ReadingMove {
  readonly toward: boolean;
  // A side the reading fell short on gets better.
  readonly improves: boolean;
  // The side a change is for: added claims should fail what people sent back, removed ones pass what they accepted.
  readonly acceptedBetter: boolean;
  readonly sentBackBetter: boolean;
  readonly onLive: boolean;
  readonly before: readonly CalibrationShortfall[];
  readonly after: readonly CalibrationShortfall[];
}

const LEEWAY = 1e-9;

const noWorse = (
  before: number | null,
  after: number | null,
  higherIsBetter: boolean,
): boolean =>
  before === null ||
  (after !== null &&
    (higherIsBetter ? after + LEEWAY >= before : after <= before + LEEWAY));

const better = (
  before: number | null,
  after: number | null,
  higherIsBetter: boolean,
): boolean =>
  before !== null &&
  after !== null &&
  (higherIsBetter ? after > before + LEEWAY : after + LEEWAY < before);

/**
 * Whether no side gets worse with the candidate claims: a side too thin to
 * decide on counts too, so a change never trades it away; nor does A/A
 * discordance grow, nor a side read before go unread.
 */
export const noSideWorse = (
  before: CalibrationFigures,
  after: CalibrationFigures,
  standard: CalibrationStandard,
): boolean =>
  noWorse(before.success, after.success, true) &&
  noWorse(before.sentBackSuccess, after.sentBackSuccess, false) &&
  noWorse(before.discordance, after.discordance, false) &&
  sidesReadOf(after, standard).length >= sidesReadOf(before, standard).length;

/**
 * Whether no side gets clearly worse: a figure may move within its sampling
 * error, as a rewrite read on a few tasks does by chance; nor does a side read
 * before go unread.
 */
export const noSideClearlyWorse = (
  before: CalibrationFigures,
  after: CalibrationFigures,
  standard: CalibrationStandard,
): boolean =>
  !clearlyWorseOf('success', before, after) &&
  !clearlyWorseOf('sent-back', before, after) &&
  !clearlyWorseOf('discordance', before, after) &&
  sidesReadOf(after, standard).length >= sidesReadOf(before, standard).length;

/**
 * Whether the candidate claims move the reading toward on-live: no side gets
 * worse, and a side it fell short on gets better.
 */
export const readingMoveOf = (
  before: CalibrationFigures,
  after: CalibrationFigures,
  standard: CalibrationStandard,
): ReadingMove => {
  const sides = sidesReadOf(before, standard);
  // A judge proposal's reading has no question: it reads the bars alone.
  const shortBefore = calibrationShortfallsOf(before, standard, undefined);
  const shortAfter = calibrationShortfallsOf(after, standard, undefined);
  const accepted = sides.includes('accepted');
  const sentBack = sides.includes('sent-back');
  const improves =
    (shortBefore.includes('success') &&
      better(before.success, after.success, true)) ||
    (shortBefore.includes('sent-back') &&
      better(before.sentBackSuccess, after.sentBackSuccess, false)) ||
    (shortBefore.includes('discordance') &&
      better(before.discordance, after.discordance, false));

  return {
    toward: noSideWorse(before, after, standard) && improves,
    improves,
    acceptedBetter: accepted && better(before.success, after.success, true),
    sentBackBetter:
      sentBack && better(before.sentBackSuccess, after.sentBackSuccess, false),
    onLive: shortAfter.length === 0 && sidesReadOf(after, standard).length > 0,
    before: shortBefore,
    after: shortAfter,
  };
};
