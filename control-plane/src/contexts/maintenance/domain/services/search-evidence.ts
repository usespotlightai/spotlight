import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  patternSignalOf,
  signalCodeOf,
} from '@maintenance/domain/services/pattern-signal';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// What a station search compares on for a pattern: its per-run signal, frozen as a code, and the tasks and runs it was found on.
export interface SearchEvidence {
  readonly code: string;
  readonly shows: string;
  readonly gate: 'yes' | 'conditional';
  readonly tasks: readonly TaskId[];
  readonly runs: readonly { readonly runId: RunId; readonly taskId: TaskId }[];
}

/**
 * Null when no replay can score a run on the pattern: its mode is not seen
 * in one run, or, for a correction pattern, the judge is not yet shown stable
 * on its claim. The search then compares on station success, as before.
 */
export const searchEvidenceOf = (pattern: Pattern): SearchEvidence | null => {
  const { evidence } = pattern;
  const defined = patternSignalOf(pattern);

  if (
    evidence.source !== 'usage' ||
    !defined.observable ||
    defined.gate === 'judge-stable'
  ) {
    return null;
  }

  const { finding } = evidence;
  const tasks = new Map(
    [
      ...finding.namedTasks.map((each) => each.taskId),
      ...finding.examples.map((each) => each.taskId),
    ].map((each) => [each.value, each]),
  );

  return tasks.size === 0
    ? null
    : {
        code: signalCodeOf(defined.signal),
        shows: defined.shows,
        gate: defined.gate,
        tasks: [...tasks.values()],
        runs: finding.examples.map((each) => ({
          runId: each.runId,
          taskId: each.taskId,
        })),
      };
};
