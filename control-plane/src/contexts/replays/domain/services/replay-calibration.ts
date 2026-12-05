import {
  type PassRule,
  passRuleOf,
} from '@replays/domain/services/accepted-pass-rule';
import { repeatsByOriginal } from '@replays/domain/services/replay-results';
import type { ScoredCandidate } from '@replays/domain/services/set-noise';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type {
  EntryOutcome,
  ReplayOutcome,
} from '@replays/domain/value-objects/replay-outcome.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface CalibrationFigures {
  readonly runs: number;
  readonly succeeded: number;
  readonly success: number | null;
  readonly pairedTasks: number;
  readonly discordantTasks: number;
  readonly discordance: number | null;
  // Tasks, judged at least once, whose replayed run people accepted as it left the work: success is read on these alone.
  readonly uncorrectedTasks: number;
}

export const CALIBRATION_SHORTFALLS = ['success', 'discordance'] as const;

export type CalibrationShortfall = (typeof CALIBRATION_SHORTFALLS)[number];

export const figuresOf = (
  counts: Pick<
    CalibrationFigures,
    | 'runs'
    | 'succeeded'
    | 'pairedTasks'
    | 'discordantTasks'
    | 'uncorrectedTasks'
  >,
): CalibrationFigures => ({
  runs: counts.runs,
  uncorrectedTasks: counts.uncorrectedTasks,
  succeeded: counts.succeeded,
  pairedTasks: counts.pairedTasks,
  discordantTasks: counts.discordantTasks,
  success: counts.runs > 0 ? counts.succeeded / counts.runs : null,
  discordance:
    counts.pairedTasks > 0 ? counts.discordantTasks / counts.pairedTasks : null,
});

const MEASURED_STATES: readonly ReplayState[] = [
  'finished',
  'ceiling-reached',
  'stopped',
];

const scored = (entry: EntryOutcome): boolean =>
  entry.hasEnded && entry.concluded && entry.succeeded !== null;

// A replay of the whole set by the live config, every run at least twice: its
// set holds only tasks people accepted, so its success is replay against live.
export const measuresCalibration = (
  replay: ReplayOutcome,
  candidate: Pick<ScoredCandidate, 'isLive'>,
): boolean =>
  candidate.isLive && replay.runSubset === null && replay.repeats >= 2;

export const measuredBy = (
  replay: ReplayOutcome,
  candidate: Pick<ScoredCandidate, 'isLive'>,
): boolean =>
  measuresCalibration(replay, candidate) &&
  MEASURED_STATES.includes(replay.current);

// What a calibration reads: replays of the station's first run of a task
// alone, and success only on those people accepted as they left the work.
export interface CalibrationOriginals {
  readonly firstRuns: ReadonlySet<string>;
  readonly uncorrected: ReadonlySet<string>;
}

// The first runs whose own change is the one people accepted at the station,
// with no correction faulting it: a replay sees all a person said to them.
export const calibrationOriginalsOf = (
  originals: readonly RunId[],
  acceptedRunOf: ReadonlyMap<string, RunId>,
  corrected: ReadonlySet<string>,
  firstRuns: ReadonlySet<string>,
): CalibrationOriginals => ({
  firstRuns,
  uncorrected: new Set(
    originals
      .filter(
        (each) =>
          firstRuns.has(each.value) &&
          acceptedRunOf.get(each.value)?.equals(each) === true &&
          !corrected.has(each.value),
      )
      .map((each) => each.value),
  ),
});

// A run people accepted only after correcting it was judged against the
// corrected change, which its replay cannot see: success counts only replays
// of `uncorrected` originals. Discordance counts every first run.
const uncorrectedAmong = (
  replay: ReplayOutcome,
  uncorrected: ReadonlySet<string>,
): readonly EntryOutcome[] =>
  replay.entries.filter(
    (each) => scored(each) && uncorrected.has(each.original.value),
  );

export const calibrationFiguresOf = (
  replay: ReplayOutcome,
  { firstRuns, uncorrected }: CalibrationOriginals,
): CalibrationFigures => {
  const judged = uncorrectedAmong(replay, uncorrected);
  const succeeded = judged.filter((each) => each.succeeded === true).length;
  const pairs = [
    ...repeatsByOriginal(
      replay.entries.filter((each) => firstRuns.has(each.original.value)),
    ).values(),
  ].flatMap((repeats) => {
    const judgedRepeats = repeats
      .filter(scored)
      .sort((one, other) => one.repeat - other.repeat);
    const first = itemAt(judgedRepeats, 0);
    const second = itemAt(judgedRepeats, 1);

    return first && second ? [first.succeeded !== second.succeeded] : [];
  });

  return figuresOf({
    runs: judged.length,
    succeeded,
    uncorrectedTasks: new Set(judged.map((each) => each.taskId.value)).size,
    pairedTasks: pairs.length,
    discordantTasks: pairs.filter(Boolean).length,
  });
};

export const calibrationPassRuleOf = (
  replay: ReplayOutcome,
  { uncorrected }: CalibrationOriginals,
  verdictAt: (position: number) => JudgeVerdict | null,
): PassRule | null =>
  passRuleOf(uncorrectedAmong(replay, uncorrected), verdictAt);

export const isEnoughToCalibrate = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
): boolean => figures.pairedTasks >= standard.minTasks;

// Enough tasks people accepted without a correction to read success on.
export const readsSuccess = (
  figures: Pick<CalibrationFigures, 'uncorrectedTasks'>,
  standard: CalibrationStandard,
): boolean => figures.uncorrectedTasks >= standard.minTasks;

export const calibrationShortfallsOf = (
  figures: CalibrationFigures,
  standard: CalibrationStandard,
): readonly CalibrationShortfall[] => [
  ...(readsSuccess(figures, standard) &&
  figures.success !== null &&
  figures.success < standard.minSuccess
    ? ['success' as const]
    : []),
  ...(figures.discordance !== null &&
  figures.discordance > standard.maxDiscordance
    ? ['discordance' as const]
    : []),
];
