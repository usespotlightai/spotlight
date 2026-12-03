import type { PushDiffStage } from '@change-review/domain/aggregates/push-diff.aggregate';
import type { PushDiffStatus } from '@change-review/domain/lifecycles/push-diff.lifecycle';
import type {
  RunnerAssignment,
  RunnerHistory,
} from '@change-review/domain/value-objects/runner-assignment.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('push diff', problem);

const settled = (
  status: PushDiffStatus,
  assignment: RunnerAssignment,
): RunnerHistory => {
  if (assignment.holdsRunner) {
    throw inconsistent(`is ${status}, yet still holds a runner`);
  }

  return assignment.history;
};

export const pushDiffStageOf = (stored: {
  readonly status: PushDiffStatus;
  readonly failure: string | null;
  readonly assignment: RunnerAssignment;
}): PushDiffStage => {
  const { status, failure, assignment } = stored;
  const wrongFailure = (): InconsistentStateError =>
    inconsistent(`is ${status} with ${failure === null ? 'no' : 'a'} failure`);

  if (status === 'failed') {
    if (failure === null) {
      throw wrongFailure();
    }

    return { kind: status, history: settled(status, assignment), failure };
  }
  if (failure !== null) {
    throw wrongFailure();
  }

  return status === 'waiting'
    ? { kind: status, assignment }
    : { kind: status, history: settled(status, assignment) };
};
