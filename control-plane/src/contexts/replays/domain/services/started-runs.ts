import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface ReplayedRun {
  readonly hasEnded: boolean;
  readonly run: unknown;
  readonly measures: { readonly steps: number | null } | null;
}

/**
 * Whether a replay run's agent started: it took a step. A run that took none
 * failed before its agent ran, as when its harness refused to start or the
 * runner was at a usage limit, so it tells nothing of a pattern either way.
 */
export const agentStarted = (entry: {
  readonly measures: { readonly steps: number | null } | null;
}): boolean => (entry.measures?.steps ?? 0) > 0;

const neverStarted = (each: ReplayedRun): boolean =>
  each.hasEnded && each.run !== null && !agentStarted(each);

// The tasks of a replay's ended runs whose agent never started, once for each such run.
export const unstartedTasksOf = (
  outcome: ReplayOutcome | null,
): readonly TaskId[] =>
  (outcome?.entries ?? []).flatMap((each) =>
    neverStarted(each) ? [each.taskId] : [],
  );
