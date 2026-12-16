import {
  type Pattern,
  READY_WITHIN_MS,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  patternSignalOf,
  signalCodeOf,
} from '@maintenance/domain/services/pattern-signal';
import type { ConfigPart } from '@maintenance/domain/value-objects/config-part';
import {
  FAILURE_MODES,
  failsOnlyLive,
} from '@maintenance/domain/value-objects/failure-mode';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// What a station search compares on for a pattern: its per-run signal, frozen as a code, and the tasks and runs it was found on.
export interface SearchEvidence {
  readonly code: string;
  readonly shows: string;
  readonly gate: 'yes' | 'conditional' | 'no';
  // replay: the search's seed replays the pattern's tasks to see whether replay can prove a fix. canary: no replay can, so the search proposes one change for a canary on live tasks.
  readonly proof: 'replay' | 'canary';
  // The skills and tools the pattern proved no run used, which its fix may remove.
  readonly unused: readonly ConfigPart[];
  readonly tasks: readonly TaskId[];
  readonly runs: readonly { readonly runId: RunId; readonly taskId: TaskId }[];
  // How often it came: the tasks it was found on over the days since it was first seen, which tells the search whether new gate tasks will come in time.
  readonly recent: PatternRecent | null;
  // Its signal is a failing tool call, so a fix shows as fewer tool errors.
  readonly countsToolErrors: boolean;
  // Its signal is a run's cost, so a fix is a cheaper config.
  readonly lowersCost: boolean;
  // The claim a judge marks on every replayed run of the search, for a pattern of corrections.
  readonly claim: string | null;
}

type SearchedRun = SearchEvidence['runs'][number];

interface PatternRecent {
  readonly tasks: number;
  readonly days: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const recentOf = (pattern: Pattern, now: Date | null): PatternRecent | null => {
  const { evidence } = pattern;

  return now && evidence.source === 'usage'
    ? {
        tasks: evidence.finding.tasks,
        days: Math.max(
          1,
          (now.getTime() - evidence.finding.from.getTime()) / DAY_MS,
        ),
      }
    : null;
};

const unusedOf = (finding: UsageFinding): readonly ConfigPart[] => {
  const about = finding.detector === 'unused-skill' ? finding.about : null;

  return about?.kind === 'skill' || about?.kind === 'tool'
    ? [{ kind: about.kind, name: about.name }]
    : [];
};

const tasksOf = (pattern: Pattern): readonly TaskId[] => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage') {
    return [];
  }

  const { finding } = evidence;

  return [
    ...new Map(
      [
        ...finding.namedTasks.map((each) => each.taskId),
        ...finding.examples.map((each) => each.taskId),
      ].map((each) => [each.value, each]),
    ).values(),
  ];
};

const runsOf = (pattern: Pattern): SearchEvidence['runs'] =>
  pattern.evidence.source === 'usage'
    ? pattern.evidence.finding.examples.map((each) => ({
        runId: each.runId,
        taskId: each.taskId,
      }))
    : [];

// The station's corrected tasks of the window that surfaced it, over the days since the first.
const recentCorrectionsOf = (
  pattern: Pattern,
  now: Date | null,
): PatternRecent | null => {
  const station = pattern.searchedStation;
  const recent = now
    ? pattern.members.filter(
        (each) =>
          each.stationId.equals(station) &&
          now.getTime() - each.at.getTime() <= READY_WITHIN_MS,
      )
    : [];

  if (!now || recent.length === 0) {
    return null;
  }

  const first = Math.min(...recent.map((each) => each.at.getTime()));

  return {
    tasks: new Set(recent.map((each) => each.taskId.value)).size,
    days: Math.max(1, (now.getTime() - first) / DAY_MS),
  };
};

/**
 * A pattern of corrections at the searched station: a judge marks a claim made
 * from it once on each replayed run. The judge's noise is weighed as a
 * conditional signal's, against the other tasks. The runs are those its
 * corrections fault.
 */
const correctionEvidenceOf = (
  pattern: Pattern,
  now: Date | null,
  corrected: readonly SearchedRun[],
): SearchEvidence | null => {
  const defined = patternSignalOf(pattern);
  const station = pattern.searchedStation;
  const tasks = [
    ...new Map(
      pattern.members
        .filter((each) => each.stationId.equals(station))
        .map((each) => [each.taskId.value, each.taskId]),
    ).values(),
  ];
  const forCanary = pattern.searchEnd?.waitsFor === 'canary';

  if (!defined.observable || defined.signal.mode !== 'judged-claim') {
    return null;
  }

  return {
    code: signalCodeOf(defined.signal),
    shows: defined.shows,
    gate: 'conditional',
    proof: forCanary || tasks.length === 0 ? 'canary' : 'replay',
    unused: [],
    tasks,
    runs: corrected.filter((run) =>
      tasks.some((task) => task.equals(run.taskId)),
    ),
    recent: recentCorrectionsOf(pattern, now),
    countsToolErrors: false,
    lowersCost: false,
    claim: defined.signal.claim,
  };
};

// No replay can show it: by its failure mode, or because its failure is one the runner gives only on live runs. Whatever a search found, only a canary proves its fix.
export const replayCannotShow = (pattern: Pattern): boolean => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage') {
    return false;
  }

  const defined = patternSignalOf(pattern);

  return (
    FAILURE_MODES[evidence.finding.detector].gate === 'no' ||
    (defined.observable && failsOnlyLive(defined.signal))
  );
};

/**
 * Null when the search compares on station success: a usage pattern whose
 * signal it cannot read. A pattern no replay can show, by its mode or by a
 * search that found replay cannot prove its fix, is proposed for a canary. A
 * pattern of corrections compares on a judged claim; `corrected` are the
 * runs its corrections fault.
 */
export const searchEvidenceOf = (
  pattern: Pattern,
  now: Date | null = null,
  corrected: readonly SearchedRun[] = [],
): SearchEvidence | null => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage') {
    return correctionEvidenceOf(pattern, now, corrected);
  }

  const defined = patternSignalOf(pattern);
  const rule = FAILURE_MODES[evidence.finding.detector];
  const tasks = tasksOf(pattern);
  const forCanary = pattern.searchEnd?.waitsFor === 'canary';

  const readable =
    defined.observable && defined.gate !== 'judge-stable' && tasks.length > 0;

  // No replay can show it by its mode, or a search found replay cannot prove its fix: a canary decides.
  if (rule.gate === 'no' || (forCanary && !readable)) {
    return {
      code: JSON.stringify({ mode: evidence.finding.detector }),
      shows: pattern.summary,
      gate: 'no',
      proof: 'canary',
      unused: unusedOf(evidence.finding),
      tasks,
      runs: runsOf(pattern),
      recent: null,
      countsToolErrors: false,
      lowersCost: false,
      claim: null,
    };
  }
  if (!readable) {
    return null;
  }

  return {
    code: signalCodeOf(defined.signal),
    shows: defined.shows,
    gate: defined.gate,
    proof: forCanary || replayCannotShow(pattern) ? 'canary' : 'replay',
    unused: [],
    tasks,
    runs: runsOf(pattern),
    recent: recentOf(pattern, now),
    countsToolErrors: evidence.finding.detector === 'failing-tool-call',
    lowersCost: evidence.finding.detector === 'cost-outlier',
    claim: null,
  };
};
