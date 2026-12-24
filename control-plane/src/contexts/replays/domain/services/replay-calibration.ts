import type { ScoredRun } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import {
  type PassRule,
  passRuleOf,
} from '@replays/domain/services/accepted-pass-rule';
import type { CalibrationResume } from '@replays/domain/services/calibration-resume';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import { neverReachedTheAgent } from '@replays/domain/services/failure-blame';
import {
  type CorrectionTheme,
  enforcementOf,
  judgeClaimOf,
} from '@replays/domain/services/judge-claim-themes';
import { repeatsByOriginal } from '@replays/domain/services/replay-results';
import type { ScoredCandidate } from '@replays/domain/services/set-noise';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type {
  EntryOutcome,
  ReplayOutcome,
} from '@replays/domain/value-objects/replay-outcome.vo';
import type { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';
import type { SentBackMeasure } from '@replays/domain/value-objects/sent-back-measure';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/** A claim of the judge and how many replays of accepted work failed it. */
export interface ClaimMiss {
  readonly claim: string;
  readonly failed: number;
  // A must-hold claim fails a run on its own.
  readonly mustHold: boolean;
}

export interface CalibrationFigures {
  readonly runs: number;
  readonly succeeded: number;
  readonly success: number | null;
  // A/A pairs: a task pairs once in each reading it is read in.
  readonly pairedTasks: number;
  readonly discordantTasks: number;
  readonly discordance: number | null;
  // Tasks paired in any reading, each once: the minimum and A/A's sampling error count these (DOP-78).
  readonly distinctPairedTasks: number;
  // Tasks, judged at least once, whose replayed run people accepted as it left the work: success is read on these alone.
  readonly uncorrectedTasks: number;
  // First runs people sent back or corrected, judged as the sideMeasure says: the judge should not pass them.
  readonly sentBackRuns: number;
  readonly sentBackSucceeded: number;
  readonly sentBackSuccess: number | null;
  readonly sentBackTasks: number;
  // What the sent-back side read: the work people sent back as they received it, or, on readings from before R11-P3-18, replays of it.
  readonly sentBackMeasure: SentBackMeasure;
  // The claims failed replays of accepted work missed most, most first: the must-hold ones, then the others.
  readonly missedClaims: readonly ClaimMiss[];
  // Failed replays of accepted work that missed the judge's reference question, the comparison with the accepted run.
  readonly referenceMisses: number;
  // Replays of the set's first runs that failed before their agent took a turn, such as on a rejected credential: the reading leaves them out (R11-P3-14).
  readonly unreachedRuns: number;
  // The set's first runs people sent back only because their branch conflicts with its base, which no replay or judge of the run's own change meets: the reading leaves them out (R11-P3-47).
  readonly conflictOnlyRuns: number;
  // The set's first runs whose work came back with nothing faulting the run's own change, such as checks that failed in a GitHub outage: the reading leaves them out (R11-P3-49).
  readonly unattributedRuns: number;
}

export const CALIBRATION_SHORTFALLS = [
  'success',
  'sent-back',
  'discordance',
] as const;

export type CalibrationShortfall = (typeof CALIBRATION_SHORTFALLS)[number];

// The two directions a reading checks replay against people's decision on a first run.
export const CALIBRATION_SIDES = ['accepted', 'sent-back'] as const;

export type CalibrationSide = (typeof CALIBRATION_SIDES)[number];

const MOST_MISSED_CLAIMS = 3;

const shareOf = (count: number, of: number): number | null =>
  of > 0 ? count / of : null;

type SentBackCounts = Pick<
  CalibrationFigures,
  | 'sentBackRuns'
  | 'sentBackSucceeded'
  | 'sentBackTasks'
  | 'referenceMisses'
  | 'unreachedRuns'
  | 'conflictOnlyRuns'
  | 'unattributedRuns'
  | 'sentBackMeasure'
> & {
  // Misses read before claims could be must-hold have no flag.
  readonly missedClaims: readonly (Omit<ClaimMiss, 'mustHold'> & {
    readonly mustHold?: boolean;
  })[];
};

const NONE_SENT_BACK: SentBackCounts = {
  sentBackRuns: 0,
  sentBackSucceeded: 0,
  sentBackTasks: 0,
  missedClaims: [],
  // Readings kept before Spotlight counted them have none.
  referenceMisses: 0,
  unreachedRuns: 0,
  // Readings kept before R11-P3-47 left none out.
  conflictOnlyRuns: 0,
  // Readings kept before R11-P3-49 left none out.
  unattributedRuns: 0,
  // Readings kept before R11-P3-18 read replays.
  sentBackMeasure: 'replays',
};

export const figuresOf = (
  read: Pick<
    CalibrationFigures,
    | 'runs'
    | 'succeeded'
    | 'pairedTasks'
    | 'discordantTasks'
    | 'uncorrectedTasks'
  > &
    Partial<SentBackCounts> &
    Partial<Pick<CalibrationFigures, 'distinctPairedTasks'>>,
): CalibrationFigures => {
  const counts = { ...NONE_SENT_BACK, ...read };

  return {
    runs: counts.runs,
    uncorrectedTasks: counts.uncorrectedTasks,
    succeeded: counts.succeeded,
    pairedTasks: counts.pairedTasks,
    discordantTasks: counts.discordantTasks,
    success: shareOf(counts.succeeded, counts.runs),
    discordance: shareOf(counts.discordantTasks, counts.pairedTasks),
    distinctPairedTasks: counts.distinctPairedTasks ?? counts.pairedTasks,
    sentBackRuns: counts.sentBackRuns,
    sentBackSucceeded: counts.sentBackSucceeded,
    sentBackSuccess: shareOf(counts.sentBackSucceeded, counts.sentBackRuns),
    sentBackTasks: counts.sentBackTasks,
    sentBackMeasure: counts.sentBackMeasure,
    missedClaims: counts.missedClaims.map((each) => ({
      claim: each.claim,
      failed: each.failed,
      mustHold: each.mustHold ?? false,
    })),
    referenceMisses: counts.referenceMisses,
    unreachedRuns: counts.unreachedRuns,
    conflictOnlyRuns: counts.conflictOnlyRuns,
    unattributedRuns: counts.unattributedRuns,
  };
};

const MEASURED_STATES: readonly ReplayState[] = [
  'finished',
  'ceiling-reached',
  'stopped',
];

const scored = (entry: ScoredRun): boolean =>
  entry.hasEnded && entry.concluded && entry.succeeded !== null;

// A replay of the whole set by the live config, every run at least twice: its
// set holds the first runs of tasks people accepted, so it reads replay against
// people's decision on each.
export const measuresCalibration = (
  replay: ReplayOutcome,
  candidate: Pick<ScoredCandidate, 'isLive'>,
): boolean =>
  candidate.isLive && replay.runSubset === null && replay.repeats >= 2;

// A replay that measures a reading, or grows one, by the live config: it reads the own work of the first runs people sent back among its originals too.
export const readsCalibration = (
  replay: { outcome(): ReplayOutcome; readonly grows: unknown },
  candidate: Pick<ScoredCandidate, 'isLive'>,
): boolean =>
  candidate.isLive &&
  (measuresCalibration(replay.outcome(), candidate) || replay.grows !== null);

// A replay its search's end cut short reads nothing, so it never stands as a reading (R11-F18).
export const standsAsReading = (replay: EndedReplay): boolean =>
  replay.stoppedBecause !== 'search-ended';

const endedMeasured = (replay: EndedReplay): boolean =>
  MEASURED_STATES.includes(replay.current) && standsAsReading(replay);

interface EndedReplay {
  readonly current: ReplayState;
  readonly stoppedBecause: ReplayStopCause | null;
}

export const measuredBy = (
  replay: EndedReplay & { outcome(): ReplayOutcome },
  candidate: Pick<ScoredCandidate, 'isLive'>,
): boolean =>
  measuresCalibration(replay.outcome(), candidate) && endedMeasured(replay);

// A replay of more of the set's tasks, grown onto a reading, ended with what it scored.
export const grownBy = (
  replay: EndedReplay & { readonly grows: unknown },
): boolean => replay.grows !== null && endedMeasured(replay);

export const growthHeld = (
  chain: readonly (EndedReplay & { readonly id: ReplayId })[],
  replays: readonly (EndedReplay & { readonly grows: ReplayId | null })[],
): boolean =>
  replays.some(({ grows, current, stoppedBecause }) => {
    const growsChain = chain.some((read) => grows?.equals(read.id) === true);

    return (
      growsChain && current === 'stopped' && stoppedBecause === 'requested'
    );
  });

// A calibration of the set paused at its ceiling, of all its tasks or a growth, waits for its budget and then goes on, so no growth replays beside it. One of an older config or judge ends once Spotlight looks at it, so it holds none back.
export const growthPaused = (
  setId: ReplaySetId,
  paused: readonly {
    readonly setId: ReplaySetId;
    readonly resume: Pick<CalibrationResume, 'kind'>;
  }[],
): boolean =>
  paused.some(
    (each) =>
      each.setId.equals(setId) &&
      each.resume.kind !== 'stale' &&
      each.resume.kind !== 'judge-changed',
  );

// A reading grown by more replays reads their entries as one replay's: the
// positions of each follow on from the replay before.
export const grownEntriesOf = (
  replays: readonly {
    readonly entries: readonly EntryOutcome[];
    readonly verdicts: ReadonlyMap<number, JudgeVerdict | null>;
  }[],
): {
  readonly entries: readonly EntryOutcome[];
  readonly verdictAt: (position: number) => JudgeVerdict | null;
} => {
  const verdicts = new Map<number, JudgeVerdict | null>();
  let offset = 0;
  const entries = replays.flatMap((replay) => {
    const from = offset;

    offset += Math.max(0, ...replay.entries.map((each) => each.position + 1));
    for (const [position, verdict] of replay.verdicts) {
      verdicts.set(from + position, verdict);
    }

    return replay.entries.map((each) => ({
      ...each,
      position: from + each.position,
    }));
  });

  return {
    entries,
    verdictAt: (position) => verdicts.get(position) ?? null,
  };
};

// The newest readings of a config read together, at most, so the reading costs no more as the station's history grows.
export const MOST_POOLED = 6;

// Replays that grow one reading, at most: a figure still within its sampling error after them stays a caveat.
export const MOST_GROWTHS = 2;

// The originals a reading's replays scored at least once.
export const readOriginalsOf = (
  replays: readonly Pick<ReplayOutcome, 'entries'>[],
): ReadonlySet<string> =>
  new Set(
    replays.flatMap((replay) =>
      replay.entries.filter(scored).map((each) => each.original.value),
    ),
  );

// The set's first runs a borderline reading has not read, on a side that tells
// more of a figure it reads near its bar: A/A discordance counts either side.
export const growthRunsOf = (
  runs: readonly RunId[],
  read: ReadonlySet<string>,
  {
    uncorrected,
    sentBack,
  }: Pick<CalibrationOriginals, 'uncorrected' | 'sentBack'>,
  borderlines: readonly Pick<CalibrationBorderline, 'figure'>[],
): readonly RunId[] => {
  const near = (figure: CalibrationShortfall): boolean =>
    borderlines.some((each) => each.figure === figure);
  const helps = (run: RunId): boolean =>
    (uncorrected.has(run.value) && (near('success') || near('discordance'))) ||
    (sentBack.has(run.value) && (near('sent-back') || near('discordance')));

  return runs.filter((run) => !read.has(run.value) && helps(run));
};

// What a calibration reads: replays of the station's first run of a task
// alone, success on those people accepted as they left the work, and failure
// on those whose own change people or agents faulted.
export interface CalibrationOriginals {
  readonly firstRuns: ReadonlySet<string>;
  readonly uncorrected: ReadonlySet<string>;
  readonly sentBack: ReadonlySet<string>;
  // First runs of accepted tasks sent back only because their branch conflicts with its base: a replay starts from a fixed base and the judge reads the run's own change, so neither meets the conflict, and the reading leaves them out (R11-P3-47).
  readonly conflictOnly?: ReadonlySet<string>;
  // First runs whose work came back with nothing faulting their own change, such as the line moving it back for checks that failed: there is no fault for the judge to find, so the reading leaves them out (R11-P3-49).
  readonly unattributed?: ReadonlySet<string>;
}

// Which runs are on which side, by two owners' answers. A person's send-back is no verdict of its own: it faults the run only through what it carries, a note, a correction or a classification naming a mistake, which Maintenance answers as `faulted` (R11-P3-49).
export interface CalibrationVerdicts {
  // Insights' station-success answer: the runs whose work came back, or that a correction faults.
  readonly cameBack: ReadonlySet<string>;
  // Maintenance's correction answer: the runs a correction faults for their own work.
  readonly faulted: ReadonlySet<string>;
  // Runs no correction faults yet, with one that may once grouping classifies it.
  readonly awaiting: ReadonlySet<string>;
  // Runs sent back only for a conflict with their base, by a correction or by the line.
  readonly conflictOnly: ReadonlySet<string>;
  // Of those, the runs that handed over as done and whose task the line then moved on from their station for the conflict: nothing came back to the station, yet the line overrode the work.
  readonly conflictAfterDone: ReadonlySet<string>;
  // Each run's later runs of its task at its station, by Insights.
  readonly laterRuns: ReadonlyMap<string, readonly string[]>;
  // Maintenance's answer: the runs a person sent back for their own change, not for a conflict with the base or an outside cause.
  readonly sentBackByPerson: ReadonlySet<string>;
  // For each run, the run of its task at its station whose work the station kept in the end, by Insights.
  readonly keptWork: ReadonlyMap<string, string>;
}

// A first run is accepted as it was only when no person sent its station's work on the task back later. A person's send-back of a later run at the station, for its own change, sends the first run's work back too, unless its station kept the first run's own work in the end (R11-P1-76). The send-back is the person's verdict on the station's work on the task, not on one run's lines: a correction is not tied to the run that wrote what it names.
const sentBackLaterOf = (
  run: string,
  {
    laterRuns,
    sentBackByPerson,
    keptWork,
  }: Pick<CalibrationVerdicts, 'laterRuns' | 'sentBackByPerson' | 'keptWork'>,
): boolean =>
  keptWork.get(run) !== run &&
  (laterRuns.get(run) ?? []).some((each) => sentBackByPerson.has(each));

// The first runs of tasks whose work their station kept. A run is sent back only when its station failed it and a correction faults its own change: a person's send-back with a note, a push or revert over the work, or words grouping classified as a mistake, with no cause outside the run. A person's send-back of a later run of its task at the station sends it back too (R11-P1-76). A send-back with none of these, as one with no note, names no fault in the work. One that came back for a conflict with its base alone is conflict-only, and one that came back with nothing faulting its change, as when the line moved it back for checks that failed or a person sent it back with no note, is unattributed: both are off the reading (R11-P3-47, R11-P3-49). The rest are accepted. One with a correction grouping has yet to classify is on neither side until it does.
export const calibrationOriginalsOf = (
  originals: readonly RunId[],
  accepted: ReadonlySet<string>,
  firstRuns: ReadonlySet<string>,
  verdicts: CalibrationVerdicts,
): CalibrationOriginals => {
  const { cameBack, faulted, awaiting, conflictOnly, conflictAfterDone } =
    verdicts;
  const sentBackLater = (run: string): boolean =>
    sentBackLaterOf(run, verdicts);
  const ownFault = (run: string): boolean =>
    faulted.has(run) || sentBackLater(run);
  // A run no correction faults yet, with one grouping has to classify, may yet be faulted or not, even when its work came back: it is on no side, and not yet unattributed.
  const known = originals
    .map((each) => each.value)
    .filter(
      (each) =>
        firstRuns.has(each) &&
        accepted.has(each) &&
        (ownFault(each) || !awaiting.has(each)),
    );
  // A run that handed over as done, whose task the line then moved on for a conflict with its base, was not accepted as it was though nothing came back to its station: a review that missed the conflict would be judged against the later run people kept on the rebased branch, which no replay from its own base meets (R11-P1-90).
  const failed = known.filter(
    (each) =>
      cameBack.has(each) || sentBackLater(each) || conflictAfterDone.has(each),
  );
  const back = new Set(failed);
  const onlyConflict = (run: string): boolean =>
    conflictOnly.has(run) && !sentBackLater(run);
  const conflicted = failed.filter(onlyConflict);
  const read = failed.filter((each) => !onlyConflict(each));

  return {
    firstRuns,
    uncorrected: new Set(known.filter((each) => !back.has(each))),
    sentBack: new Set(read.filter(ownFault)),
    conflictOnly: new Set(conflicted),
    unattributed: new Set(read.filter((each) => !ownFault(each))),
  };
};

// The tasks a calibration replays first: those of the side with fewer runs
// in the set, in the set's order, sent back on a tie. A side with no runs
// is not the few. A calibration that
// stops early at its ceiling then cuts the side it has more of, not the one
// whose minimum its reading lacks (R10-22). A set balances its sides, so
// either one can be the few.
export const calibrationOrderOf = (
  entries: readonly ReplaySetEntry[],
  {
    uncorrected,
    sentBack,
  }: Pick<CalibrationOriginals, 'uncorrected' | 'sentBack'>,
): readonly TaskId[] => {
  const tasksOf = (side: ReadonlySet<string>): readonly TaskId[] =>
    entries
      .filter((each) => side.has(each.runId.value))
      .map((each) => each.taskId);
  const back = tasksOf(sentBack);
  const accepted = tasksOf(uncorrected);

  return back.length === 0 ||
    (accepted.length > 0 && accepted.length < back.length)
    ? accepted
    : back;
};

// A set balances first runs by the side of a calibration they read on, so a
// station that sends most back still holds the few it accepted, and the
// other way round.
export const calibrationOutcomesOf = (
  outcomes: ReadonlyMap<string, OriginalOutcome>,
  {
    uncorrected,
    sentBack,
  }: Pick<CalibrationOriginals, 'uncorrected' | 'sentBack'>,
): ReadonlyMap<string, OriginalOutcome> =>
  new Map([
    ...outcomes,
    ...[...uncorrected].map((run) => [run, 'accepted'] as const),
    ...[...sentBack].map((run) => [run, 'sent-back'] as const),
  ]);

// A replay cannot see a correction, so it should succeed on an `uncorrected`
// original. A `sentBack` one is read on its own work, which the judge should
// fail. Discordance counts every first run's replays.
const scoredAmong = <Run extends ScoredRun>(
  runs: readonly Run[],
  originals: ReadonlySet<string>,
): readonly Run[] =>
  runs.filter((each) => scored(each) && originals.has(each.original.value));

const tasksOf = (entries: readonly ScoredRun[]): number =>
  new Set(entries.map((each) => each.taskId.value)).size;

const succeededOf = (entries: readonly ScoredRun[]): number =>
  entries.filter((each) => each.succeeded === true).length;

// The claims a verdict fails: those it marked false and found applicable.
const missedOf = (
  verdict: Pick<JudgeVerdict, 'claims' | 'claimResults' | 'inapplicable'>,
): readonly string[] =>
  verdict.claims.filter(
    (_, at) => !verdict.claimResults[at] && !verdict.inapplicable.includes(at),
  );

const missedClaimsOf = (
  judged: readonly ScoredRun[],
  verdictAt: (position: number) => JudgeVerdict | null,
): readonly ClaimMiss[] => {
  const failed = new Map<string, { failed: number; mustHold: boolean }>();

  for (const entry of judged.filter((each) => each.succeeded === false)) {
    const verdict = verdictAt(entry.position);
    const missed = new Set(verdict ? missedOf(verdict) : []);

    for (const claim of missed) {
      const was = failed.get(claim);

      failed.set(claim, {
        failed: (was?.failed ?? 0) + 1,
        mustHold:
          (was?.mustHold ?? false) || !!verdict?.mustHold.includes(claim),
      });
    }
  }

  const most = (mustHold: boolean): readonly ClaimMiss[] =>
    [...failed]
      .filter(([, each]) => each.mustHold === mustHold)
      .map(([claim, each]) => ({ claim, ...each }))
      .sort((one, other) => other.failed - one.failed)
      .slice(0, MOST_MISSED_CLAIMS);

  return [...most(true), ...most(false)];
};

const referenceMissesOf = (
  judged: readonly ScoredRun[],
  verdictAt: (position: number) => JudgeVerdict | null,
): number =>
  judged.filter(
    (each) =>
      each.succeeded === false && verdictAt(each.position)?.reference === false,
  ).length;

// A task whose first two scored replays of one original ended alike or not: an A/A pair.
export interface ReplayPair {
  readonly taskId: string;
  readonly discordant: boolean;
}

export const replayPairsOf = (
  entries: readonly EntryOutcome[],
): readonly ReplayPair[] =>
  [...repeatsByOriginal(entries).values()].flatMap((repeats) => {
    const judgedRepeats = repeats
      .filter(scored)
      .sort((one, other) => one.repeat - other.repeat);
    const first = itemAt(judgedRepeats, 0);
    const second = itemAt(judgedRepeats, 1);

    return first && second
      ? [
          {
            taskId: first.taskId.value,
            discordant: first.succeeded !== second.succeeded,
          },
        ]
      : [];
  });

const tasksPairedOf = (pairs: readonly ReplayPair[]): number =>
  new Set(pairs.map((each) => each.taskId)).size;

// Success on replays of accepted first runs, the judge's verdict on the own work of those people sent back, and A/A discordance on replays of either.
export const calibrationFiguresOf = (
  replay: Pick<ReplayOutcome, 'entries'>,
  {
    firstRuns,
    uncorrected,
    sentBack,
    conflictOnly,
    unattributed,
  }: CalibrationOriginals,
  ownWork: readonly ScoredRun[],
  verdictAt: (position: number) => JudgeVerdict | null = () => null,
): CalibrationFigures => {
  const judged = scoredAmong(replay.entries, uncorrected);
  const sentBackJudged = scoredAmong(ownWork, sentBack);
  const pairs = replayPairsOf(
    replay.entries.filter((each) => firstRuns.has(each.original.value)),
  );

  return figuresOf({
    runs: judged.length,
    succeeded: succeededOf(judged),
    uncorrectedTasks: tasksOf(judged),
    pairedTasks: pairs.length,
    discordantTasks: pairs.filter((each) => each.discordant).length,
    distinctPairedTasks: tasksPairedOf(pairs),
    sentBackRuns: sentBackJudged.length,
    sentBackSucceeded: succeededOf(sentBackJudged),
    sentBackTasks: tasksOf(sentBackJudged),
    sentBackMeasure: 'own-work',
    missedClaims: missedClaimsOf(judged, verdictAt),
    referenceMisses: referenceMissesOf(judged, verdictAt),
    unreachedRuns: replay.entries.filter(
      (each) =>
        (uncorrected.has(each.original.value) ||
          sentBack.has(each.original.value)) &&
        neverReachedTheAgent(each),
    ).length,
    conflictOnlyRuns: new Set(
      replay.entries
        .map((each) => each.original.value)
        .filter((each) => conflictOnly?.has(each) ?? false),
    ).size,
    unattributedRuns: new Set(
      replay.entries
        .map((each) => each.original.value)
        .filter((each) => unattributed?.has(each) ?? false),
    ).size,
  });
};

// One reading's replays, oldest first, as grownEntriesOf reads them.
type ReadingReplays = Parameters<typeof grownEntriesOf>[0];

// Every reading of one config, read as one: runs and missed claims add up, and
// each reading pairs its own repeats, so one noisy reading does not decide
// alone (DOP-77). Readings of a task are not independent of each other, so the
// minimum and each bar's sampling error count a task once (DOP-78).
export const pooledReadingOf = (
  readings: readonly ReadingReplays[],
  originals: CalibrationOriginals,
  ownWork: readonly ScoredRun[],
): {
  readonly figures: CalibrationFigures;
  readonly passRule: PassRule | null;
} => {
  const { entries, verdictAt } = grownEntriesOf(readings.flat());
  const figures = calibrationFiguresOf(
    { entries },
    originals,
    ownWork,
    verdictAt,
  );
  const pairs = readings.flatMap((reading) =>
    replayPairsOf(
      grownEntriesOf(reading).entries.filter((each) =>
        originals.firstRuns.has(each.original.value),
      ),
    ),
  );
  const discordantTasks = pairs.filter((each) => each.discordant).length;

  return {
    figures: {
      ...figures,
      pairedTasks: pairs.length,
      discordantTasks,
      discordance: shareOf(discordantTasks, pairs.length),
      distinctPairedTasks: tasksPairedOf(pairs),
    },
    passRule: calibrationPassRuleOf({ entries }, originals, verdictAt),
  };
};

const calibrationPassRuleOf = (
  replay: Pick<ReplayOutcome, 'entries'>,
  { uncorrected }: CalibrationOriginals,
  verdictAt: (position: number) => JudgeVerdict | null,
): PassRule | null =>
  passRuleOf(scoredAmong(replay.entries, uncorrected), verdictAt);

export const isEnoughToCalibrate = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
): boolean => figures.distinctPairedTasks >= standard.minTasks;

export interface SideTasks {
  readonly uncorrectedTasks: number;
  readonly sentBackTasks: number;
}

// The sides with enough tasks to read, once both together reach the minimum: a
// reading decides on these, and says so when one is left out.
export const sidesReadOf = (
  tasks: SideTasks,
  standard: Pick<CalibrationStandard, 'minTasks' | 'minSideTasks'>,
): readonly CalibrationSide[] =>
  tasks.uncorrectedTasks + tasks.sentBackTasks < standard.minTasks
    ? []
    : [
        ...(tasks.uncorrectedTasks >= standard.minSideTasks
          ? ['accepted' as const]
          : []),
        ...(tasks.sentBackTasks >= standard.minSideTasks
          ? ['sent-back' as const]
          : []),
      ];

/**
 * Whether a reading reads the sides it decides on, by the question the judge asks of the set's replays. On the
 * handover question only the station's claims tell a good run from a bad one, so a reading decides only once it reads
 * replays of first runs people sent back, which those claims should fail.
 */
export const readsSidesFor = (
  question: ReferenceQuestion,
  tasks: SideTasks,
  standard: Pick<CalibrationStandard, 'minTasks' | 'minSideTasks'>,
): boolean => {
  const sides = sidesReadOf(tasks, standard);

  return question === 'handover'
    ? sides.includes('sent-back')
    : sides.length > 0;
};

/**
 * Whether a change station that would decide on the accepted side alone scored some sent-back tasks, fewer than a
 * side needs, and the judge passed every one: it refuses. With none scored, or one failing, the accepted side decides.
 */
export const passedEverySentBackSeen = (
  question: ReferenceQuestion | undefined,
  figures: SideTasks &
    Pick<CalibrationFigures, 'sentBackRuns' | 'sentBackSucceeded'>,
  standard: Pick<CalibrationStandard, 'minTasks' | 'minSideTasks'>,
): boolean => {
  const sides = sidesReadOf(figures, standard);

  return (
    question === 'change' &&
    sides.includes('accepted') &&
    !sides.includes('sent-back') &&
    figures.sentBackTasks > 0 &&
    figures.sentBackRuns > 0 &&
    figures.sentBackSucceeded === figures.sentBackRuns
  );
};

// A warning of a reading refused by that rule: short on a sent-back side it did not read, every scored run passed.
export const refusedOnSentBackSeen = (reading: {
  readonly shortfalls: readonly CalibrationShortfall[];
  readonly sidesRead: readonly CalibrationSide[];
  readonly sentBackRuns: number;
  readonly sentBackSucceeded: number;
}): boolean =>
  reading.shortfalls.includes('sent-back') &&
  !reading.sidesRead.includes('sent-back') &&
  reading.sentBackRuns > 0 &&
  reading.sentBackSucceeded === reading.sentBackRuns;

// Whether a reading can decide on the question: it paired enough tasks and reads the sides the question decides on.
export const decidesFor = (
  question: ReferenceQuestion,
  figures: CalibrationFigures,
  standard: CalibrationStandard,
): boolean =>
  isEnoughToCalibrate(figures, standard) &&
  readsSidesFor(question, figures, standard);

/**
 * What a set lacks to be calibrated, in this order: too few tasks, too few first runs people sent back at a station
 * judged on the handover question, or too few decided first runs on either side. None once a reading could decide.
 */
export type SetLack = 'tasks' | 'sent-back' | 'sides';

export const setLackOf = (
  question: ReferenceQuestion | undefined,
  tasks: number,
  sides: SideTasks,
  standard: Pick<CalibrationStandard, 'minTasks' | 'minSideTasks'>,
): SetLack | null => {
  if (tasks < standard.minTasks) {
    return 'tasks';
  }
  if (lacksSentBackSide(question, sides.sentBackTasks, standard)) {
    return 'sent-back';
  }

  return readsSidesFor(question ?? 'change', sides, standard) ? null : 'sides';
};

/**
 * Why a station is uncalibrated, once for every reader: what the set lacks first; else, for a reading that paired
 * enough tasks, too few first runs read on the sides it decides on; else too few tasks replayed twice.
 */
export type UncalibratedCause = SetLack | 'reading-sides' | 'paired';

export const uncalibratedCauseOf = (
  reading: SideTasks & {
    readonly question?: ReferenceQuestion;
    readonly tasks: number;
    readonly pairedTasks: number;
    readonly measured: boolean;
  },
  standard: Pick<CalibrationStandard, 'minTasks' | 'minSideTasks'>,
): UncalibratedCause =>
  setLackOf(reading.question, reading.tasks, reading, standard) ??
  (reading.measured && reading.pairedTasks >= standard.minTasks
    ? 'reading-sides'
    : 'paired');

// Whether a station judged on the handover question still has too few first runs people sent back to decide on.
export const lacksSentBackSide = (
  question: ReferenceQuestion | undefined,
  sentBackTasks: number,
  standard: Pick<CalibrationStandard, 'minSideTasks'>,
): boolean => question === 'handover' && sentBackTasks < standard.minSideTasks;

// The first runs people sent back that a station judged on the handover question has, and the count it needs; null when it needs none.
export interface SentBackLack {
  readonly tasks: number;
  readonly needed: number;
}

export const sentBackLackOf = (
  question: ReferenceQuestion | undefined,
  sentBackTasks: number,
  standard: Pick<CalibrationStandard, 'minSideTasks'>,
): SentBackLack | null =>
  lacksSentBackSide(question, sentBackTasks, standard)
    ? { tasks: sentBackTasks, needed: standard.minSideTasks }
    : null;

// A figure of a reading and the counts it is read on: replays that succeeded, or tasks whose two replays disagreed.
export interface CalibrationBorderline {
  readonly figure: CalibrationShortfall;
  readonly count: number;
  readonly of: number;
}

// One standard error: a figure that misses its bar by less misses it within its own sampling error (DOP-49).
const SAMPLING_ERRORS = 1;

// A share of `of`, sampled on `samples` independent draws.
export const wilsonBoundsOf = (
  count: number,
  of: number,
  samples = of,
  z = SAMPLING_ERRORS,
): { readonly low: number; readonly high: number } => {
  const rate = count / of;
  const n = samples;
  const z2 = z * z;
  const scale = 1 + z2 / n;
  const centre = (rate + z2 / (2 * n)) / scale;
  const half =
    (z / scale) * Math.sqrt((rate * (1 - rate)) / n + z2 / (4 * n * n));

  return {
    low: Math.max(0, centre - half),
    high: Math.min(1, centre + half),
  };
};

// A task's repeats mostly end alike, in one reading or across them, so a rate is sampled on its tasks, not its runs or pairs.
export const shortfallCountsOf = (
  figures: CalibrationFigures,
  figure: CalibrationShortfall,
): CalibrationBorderline & { readonly samples: number } => {
  switch (figure) {
    case 'success':
      return {
        figure,
        count: figures.succeeded,
        of: figures.runs,
        samples: figures.uncorrectedTasks,
      };
    case 'sent-back':
      return {
        figure,
        count: figures.sentBackSucceeded,
        of: figures.sentBackRuns,
        samples: figures.sentBackTasks,
      };
    case 'discordance':
      return {
        figure,
        count: figures.discordantTasks,
        of: figures.pairedTasks,
        samples: figures.distinctPairedTasks,
      };
  }
};

// A figure is clearly worse only when its interval of one standard error lies
// wholly on the worse side of the one it had: a move within both their
// sampling errors is noise (DOP-49's rule, read against the earlier figure).
export const clearlyWorseOf = (
  figure: CalibrationShortfall,
  before: CalibrationFigures,
  after: CalibrationFigures,
): boolean => {
  const was = shortfallCountsOf(before, figure);
  const is = shortfallCountsOf(after, figure);

  if (was.of === 0 || is.of === 0) {
    return false;
  }

  const earlier = wilsonBoundsOf(was.count, was.of, Math.max(1, was.samples));
  const later = wilsonBoundsOf(is.count, is.of, Math.max(1, is.samples));

  return figure === 'success'
    ? later.high < earlier.low
    : later.low > earlier.high;
};

// Where a figure reads against its bar, by one rule for every figure (DOP-49):
// it meets the bar, misses it within one standard error by Wilson's interval
// (a caveat), or misses it clearly.
export type BarReading = 'meets' | 'within-error' | 'misses';

export const barOf = (
  figure: CalibrationShortfall,
  standard: Pick<
    CalibrationStandard,
    'minSuccess' | 'maxSentBackSuccess' | 'maxDiscordance'
  >,
): number => {
  switch (figure) {
    case 'success':
      return standard.minSuccess;
    case 'sent-back':
      return standard.maxSentBackSuccess;
    case 'discordance':
      return standard.maxDiscordance;
  }
};

export const barReadingOf = (
  figure: CalibrationShortfall,
  { count, of, samples }: { count: number; of: number; samples: number },
  standard: Pick<
    CalibrationStandard,
    'minSuccess' | 'maxSentBackSuccess' | 'maxDiscordance'
  >,
): BarReading => {
  const bar = barOf(figure, standard);
  const rate = count / of;
  const lowIsGood = figure === 'success';

  if (lowIsGood ? rate >= bar : rate <= bar) {
    return 'meets';
  }

  const { low, high } = wilsonBoundsOf(count, of, samples);

  return (lowIsGood ? high >= bar : low <= bar) ? 'within-error' : 'misses';
};

// How often two replays of the same task disagree, read against the bar A/A discordance has.
const discordanceReadingOf = (
  pairs: readonly ReplayPair[],
  standard: Pick<
    CalibrationStandard,
    'minSuccess' | 'maxSentBackSuccess' | 'maxDiscordance'
  >,
): BarReading | null => {
  const count = pairs.filter((each) => each.discordant).length;

  return pairs.length === 0
    ? null
    : barReadingOf(
        'discordance',
        { count, of: pairs.length, samples: pairs.length },
        standard,
      );
};

export interface Counted {
  readonly count: number;
  readonly of: number;
}

// A/A discordance on a pattern's own tasks and on the others.
export interface PatternNoise {
  readonly inside: Counted;
  readonly outside: Counted;
}

const countedOf = (pairs: readonly ReplayPair[]): Counted => ({
  count: pairs.filter((each) => each.discordant).length,
  of: pairs.length,
});

// Noise that sits on a pattern's own tasks: they miss the A/A bar clearly,
// while enough of the others to read a side do not. A fix for the pattern may
// remove it, so its search may try with the noise stated. Null otherwise.
export const patternNoiseOf = (
  pairs: readonly ReplayPair[],
  isPatternTask: (taskId: string) => boolean,
  standard: CalibrationStandard,
): PatternNoise | null => {
  const inside = pairs.filter((each) => isPatternTask(each.taskId));
  const outside = pairs.filter((each) => !isPatternTask(each.taskId));

  return outside.length >= standard.minSideTasks &&
    discordanceReadingOf(inside, standard) === 'misses' &&
    discordanceReadingOf(outside, standard) !== 'misses'
    ? { inside: countedOf(inside), outside: countedOf(outside) }
    : null;
};

// A pattern's own claim the team began to enforce, and the accepted first runs older than that whose failed replays miss it alone.
export interface PatternClaim {
  readonly claim: string;
  readonly since: Date;
  readonly olderRuns: number;
  // The reading with those runs off the accepted side: the sent-back side and A/A discordance read the rest as before.
  readonly figures: CalibrationFigures;
}

// What a pattern's search reads of a reading off live (R11-P1-69).
export interface PatternClaimReading {
  readonly readings: readonly ReadingReplays[];
  readonly originals: CalibrationOriginals;
  readonly ownWork: readonly ScoredRun[];
  // The pattern's own claim, and what people correct the station's work for, on the runs' clock.
  readonly claim: string;
  readonly themes: readonly CorrectionTheme[];
  // When each of the set's first runs ended.
  readonly endedAt: ReadonlyMap<string, Date>;
}

// When the accepted first runs ended whose replays the judge failed on the claim.
const failingAcceptedRunsEndedAtOf = (
  entries: readonly EntryOutcome[],
  verdictAt: (position: number) => JudgeVerdict | null,
  { uncorrected }: CalibrationOriginals,
  claim: string,
  endedAt: ReadonlyMap<string, Date>,
): readonly Date[] =>
  [
    ...new Set(
      entries
        .filter((each) => {
          const verdict = verdictAt(each.position);

          return (
            scored(each) &&
            uncorrected.has(each.original.value) &&
            verdict !== null &&
            missedOf(verdict).includes(claim)
          );
        })
        .map((each) => each.original.value),
    ),
  ].flatMap((run) => {
    const ended = endedAt.get(run);

    return ended ? [ended] : [];
  });

// An accepted first run is older than the team's standard when it ended before people began to send work back for the claim, and every failed replay of it misses that claim alone; one that also misses another claim, or the reference, still counts.
const olderThanClaimOf = (
  entries: readonly EntryOutcome[],
  verdictAt: (position: number) => JudgeVerdict | null,
  { uncorrected }: CalibrationOriginals,
  claim: string,
  since: Date,
  endedAt: ReadonlyMap<string, Date>,
): ReadonlySet<string> => {
  const failedOf = new Map<string, (JudgeVerdict | null)[]>();

  for (const entry of entries.filter(
    (each) => scored(each) && each.succeeded === false,
  )) {
    const run = entry.original.value;

    failedOf.set(run, [
      ...(failedOf.get(run) ?? []),
      verdictAt(entry.position),
    ]);
  }

  return new Set(
    [...failedOf]
      .filter(([run, verdicts]) => {
        const ended = endedAt.get(run);

        return (
          uncorrected.has(run) &&
          ended !== undefined &&
          ended.getTime() < since.getTime() &&
          verdicts.every((verdict) => {
            const missed = verdict ? missedOf(verdict) : [];

            return (
              verdict?.reference !== false &&
              missed.length === 1 &&
              missed[0] === claim
            );
          })
        );
      })
      .map(([run]) => run),
  );
};

/**
 * A pattern's own claim, which people began to send work back for after they
 * accepted runs that miss it: the reading read again with those runs off the
 * accepted side still reads that side and meets its bar, and clears every other
 * bar, or misses one only within its sampling error. Null otherwise, or when no
 * run is that old.
 */
export const patternClaimOf = (
  reading: PatternClaimReading,
  standard: CalibrationStandard,
  question: ReferenceQuestion,
): PatternClaim | null => {
  const { entries, verdictAt } = grownEntriesOf(reading.readings.flat());
  // The pattern words its claim its own way: the judge's claim that covers it is the one its verdicts mark (R11-P1-76).
  const claim = judgeClaimOf(
    reading.claim,
    [
      ...new Set(
        entries.flatMap((each) => verdictAt(each.position)?.claims ?? []),
      ),
    ],
    reading.themes,
  );
  // The claim's kept claim: people send work back for it since then.
  const enforced = enforcementOf(
    claim,
    reading.themes,
    failingAcceptedRunsEndedAtOf(
      entries,
      verdictAt,
      reading.originals,
      claim,
      reading.endedAt,
    ),
  );

  if (!enforced.keep) {
    return null;
  }

  const older = olderThanClaimOf(
    entries,
    verdictAt,
    reading.originals,
    claim,
    enforced.since,
    reading.endedAt,
  );

  if (older.size === 0) {
    return null;
  }

  const without = (runs: ReadonlySet<string>): ReadonlySet<string> =>
    new Set([...runs].filter((each) => !older.has(each)));
  const { figures } = pooledReadingOf(
    reading.readings,
    {
      ...reading.originals,
      firstRuns: without(reading.originals.firstRuns),
      uncorrected: without(reading.originals.uncorrected),
    },
    reading.ownWork,
  );

  return !meetsAcceptedBar(figures, standard) ||
    missesClearly(figures, standard, question)
    ? null
    : {
        claim,
        since: enforced.since,
        olderRuns: older.size,
        figures,
      };
};

// Whether the accepted side, with the older runs set aside, still has enough tasks to read and meets its bar: a judge too strict on the claim shows there.
const meetsAcceptedBar = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
): boolean =>
  sidesReadOf(figures, standard).includes('accepted') &&
  figures.success !== null &&
  figures.success >= standard.minSuccess;

// Whether a reading cannot decide, or misses a bar beyond its sampling error; on the handover question, missing the sent-back side is never within error.
const missesClearly = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
  question: ReferenceQuestion,
): boolean => {
  const shortfalls = calibrationShortfallsOf(figures, standard, question);

  return (
    !decidesFor(question, figures, standard) ||
    borderlinesOf(figures, standard, question).length !== shortfalls.length ||
    (question === 'handover' && shortfalls.includes('sent-back'))
  );
};

// The figures that miss their bar but whose bar lies within one standard error
// of them, by Wilson's interval; the others miss it clearly.
export const borderlinesOf = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
  question: ReferenceQuestion | undefined,
): readonly CalibrationBorderline[] =>
  calibrationShortfallsOf(figures, standard, question).flatMap((figure) => {
    const counts = shortfallCountsOf(figures, figure);

    return barReadingOf(figure, counts, standard) === 'within-error' &&
      !(
        figure === 'sent-back' &&
        passedEverySentBackSeen(question, figures, standard)
      )
      ? [{ figure, count: counts.count, of: counts.of }]
      : [];
  });

export const calibrationShortfallsOf = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
  question: ReferenceQuestion | undefined,
): readonly CalibrationShortfall[] => {
  const sides = sidesReadOf(figures, standard);

  return [
    ...(sides.includes('accepted') &&
    figures.success !== null &&
    figures.success < standard.minSuccess
      ? ['success' as const]
      : []),
    ...((sides.includes('sent-back') &&
      figures.sentBackSuccess !== null &&
      figures.sentBackSuccess > standard.maxSentBackSuccess) ||
    passedEverySentBackSeen(question, figures, standard)
      ? ['sent-back' as const]
      : []),
    ...(figures.discordance !== null &&
    figures.discordance > standard.maxDiscordance
      ? ['discordance' as const]
      : []),
  ];
};
