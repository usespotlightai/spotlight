import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { CheckPatternReading } from '@replays/domain/services/check-pattern-reading';
import {
  type GainEstimate,
  gainBetween,
} from '@replays/domain/services/gain-estimate';
import {
  type EntryComparison,
  type ReplayTotals,
  type RunUsageChange,
  taskComparisons,
  totalsOf,
  usageChangeOf,
} from '@replays/domain/services/replay-results';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';

export const CHECK_RESULTS = [
  'running',
  'passed',
  'failed',
  'undecided',
] as const;

export type CheckResult = (typeof CHECK_RESULTS)[number];

export const UNDECIDED_BECAUSE = [
  'replay-gone',
  'stopped',
  'over-ceiling',
  'baseline-unfinished',
  'no-baseline',
  'too-few-scored',
  'pattern-not-reproduced',
  'pattern-unmeasured',
] as const;

export type UndecidedBecause = (typeof UNDECIDED_BECAUSE)[number];

export const FAILED_BECAUSE = [
  'too-many-regressions',
  'pattern-not-dropped',
] as const;

export type FailedBecause = (typeof FAILED_BECAUSE)[number];

export interface CheckEvaluation {
  readonly result: CheckResult;
  readonly because: UndecidedBecause | null;
  readonly failedBecause: FailedBecause | null;
  readonly entries: number;
  readonly compared: number;
  readonly tasks: readonly EntryComparison[];
  readonly candidate: ReplayTotals | null;
  readonly baseline: ReplayTotals | null;
  readonly usageChange: RunUsageChange | null;
  readonly gain: GainEstimate | null;
  // How the change did on the pattern its pull request fixes; null when it fixes none.
  readonly pattern: CheckPatternReading | null;
}

const IN_PROGRESS: readonly string[] = ['queued', 'running'];

const isScored = (each: EntryComparison): boolean =>
  each.candidateSuccess !== null && each.baselineSuccess !== null;

const undecidedBecause = (
  replay: ReplayOutcome,
  baseline: ReplayOutcome | null,
  entries: number,
  compared: number,
): UndecidedBecause | null => {
  if (replay.current === 'ceiling-reached') {
    return 'over-ceiling';
  }
  if (!baseline) {
    return 'no-baseline';
  }
  if (baseline.current !== 'finished') {
    return 'baseline-unfinished';
  }

  return compared * 2 < entries ? 'too-few-scored' : null;
};

export const evaluationOf = (
  check: ReplayCheck,
  replay: ReplayOutcome | null,
  baseline: ReplayOutcome | null,
  awaitingBaseline: boolean,
  pattern: CheckPatternReading | null = null,
): CheckEvaluation => {
  if (!replay) {
    return {
      ...(check.endedEarly
        ? { result: 'undecided', because: 'stopped', failedBecause: null }
        : awaitingBaseline
          ? { result: 'running', because: null, failedBecause: null }
          : {
              result: 'undecided',
              because: 'replay-gone',
              failedBecause: null,
            }),
      entries: 0,
      compared: 0,
      tasks: [],
      candidate: null,
      baseline: baseline && totalsOf(baseline),
      usageChange: null,
      gain: null,
      pattern,
    };
  }

  const compared = taskComparisons(replay, baseline);
  const regressions = compared.filter((each) => each.regressed);
  const scored = compared.filter(isScored).length;
  const entries = compared.length;
  const candidate = totalsOf(replay);
  const baselineTotals = baseline && totalsOf(baseline);
  const evaluation = {
    entries,
    compared: scored,
    tasks: compared,
    candidate,
    baseline: baselineTotals,
    usageChange:
      baselineTotals && usageChangeOf(candidate.usage, baselineTotals.usage),
    gain: baseline && gainBetween(replay, baseline, check.threshold.minGain),
    pattern,
  };

  // A person's stop ends it, whatever its replays or a baseline it shares do next; so does a later push once its replay ended with no baseline yet.
  if (check.wasStopped || check.wasReplacedAfter(replay)) {
    return {
      ...evaluation,
      result: 'undecided',
      because: 'stopped',
      failedBecause: null,
    };
  }
  if (!check.threshold.allows(regressions.length)) {
    return {
      ...evaluation,
      result: 'failed',
      because: null,
      failedBecause: 'too-many-regressions',
    };
  }
  if (replay.current === 'stopped') {
    return {
      ...evaluation,
      result: 'undecided',
      because: 'stopped',
      failedBecause: null,
    };
  }
  if (
    IN_PROGRESS.includes(replay.current) ||
    (baseline === null && awaitingBaseline && replay.current === 'finished') ||
    (baseline !== null && IN_PROGRESS.includes(baseline.current))
  ) {
    return {
      ...evaluation,
      result: 'running',
      because: null,
      failedBecause: null,
    };
  }

  const because = undecidedBecause(replay, baseline, entries, scored);

  if (because) {
    return { ...evaluation, result: 'undecided', because, failedBecause: null };
  }
  // A fix must cut the pattern on its own tasks, where its live config shows it.
  if (pattern?.verdict === 'not-dropped') {
    return {
      ...evaluation,
      result: 'failed',
      because: null,
      failedBecause: 'pattern-not-dropped',
    };
  }
  // A pull request for a pattern its replays cannot show is no proven fix: its live rate decides.
  if (
    pattern?.verdict === 'not-reproduced' ||
    pattern?.verdict === 'unmeasured'
  ) {
    return {
      ...evaluation,
      result: 'undecided',
      because:
        pattern.verdict === 'not-reproduced'
          ? 'pattern-not-reproduced'
          : 'pattern-unmeasured',
      failedBecause: null,
    };
  }
  if (pattern?.verdict === 'running') {
    return {
      ...evaluation,
      result: 'running',
      because: null,
      failedBecause: null,
    };
  }

  return {
    ...evaluation,
    result: 'passed',
    because: null,
    failedBecause: null,
  };
};
