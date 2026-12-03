import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  patternSignalOf,
  signalCodeOf,
} from '@maintenance/domain/services/pattern-signal';
import { FAILURE_MODES } from '@maintenance/domain/value-objects/failure-mode';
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
  // The skills the pattern proved no run used, which its fix removes.
  readonly unusedSkills: readonly string[];
  readonly tasks: readonly TaskId[];
  readonly runs: readonly { readonly runId: RunId; readonly taskId: TaskId }[];
  // How often it came: the tasks it was found on over the days since it was first seen, which tells the search whether new gate tasks will come in time.
  readonly recent: PatternRecent | null;
  // Its signal is a failing tool call, so a fix shows as fewer tool errors.
  readonly countsToolErrors: boolean;
}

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

const unusedSkillsOf = (finding: UsageFinding): readonly string[] => {
  const about = finding.detector === 'unused-skill' ? finding.about : null;

  return about?.kind === 'skill' ? [about.name] : [];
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

/**
 * Null when the search compares on station success: a correction pattern
 * whose judge is not yet shown stable on its claim, or a usage pattern whose
 * signal it cannot read. A pattern no replay can show, by its mode or by a
 * search that found it hits runs at random, is proposed for a canary.
 */
export const searchEvidenceOf = (
  pattern: Pattern,
  now: Date | null = null,
): SearchEvidence | null => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage') {
    return null;
  }

  const defined = patternSignalOf(pattern);
  const rule = FAILURE_MODES[evidence.finding.detector];
  const tasks = tasksOf(pattern);
  const forCanary = pattern.searchEnd?.waitsFor === 'canary';

  const readable =
    defined.observable && defined.gate !== 'judge-stable' && tasks.length > 0;

  // No replay can show it by its mode, or a search found it hits runs at random: a canary decides.
  if (rule.gate === 'no' || (forCanary && !readable)) {
    return {
      code: JSON.stringify({ mode: evidence.finding.detector }),
      shows: pattern.summary,
      gate: 'no',
      proof: 'canary',
      unusedSkills: unusedSkillsOf(evidence.finding),
      tasks,
      runs: runsOf(pattern),
      recent: null,
      countsToolErrors: false,
    };
  }
  if (!readable) {
    return null;
  }

  return {
    code: signalCodeOf(defined.signal),
    shows: defined.shows,
    gate: defined.gate,
    proof: forCanary ? 'canary' : 'replay',
    unusedSkills: [],
    tasks,
    runs: runsOf(pattern),
    recent: recentOf(pattern, now),
    countsToolErrors: evidence.finding.detector === 'failing-tool-call',
  };
};
