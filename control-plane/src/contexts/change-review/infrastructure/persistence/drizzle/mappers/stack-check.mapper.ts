import type { StackCheckStage } from '@change-review/domain/aggregates/stack-check.aggregate';
import type {
  RunnerAssignment,
  RunnerHistory,
} from '@change-review/domain/value-objects/runner-assignment.vo';
import type {
  CheckOutcome,
  StackCheckStatus,
} from '@change-review/domain/value-objects/stack-check.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('change stack check', problem);

const settled = (
  status: StackCheckStatus,
  assignment: RunnerAssignment,
): RunnerHistory => {
  if (assignment.holdsRunner) {
    throw inconsistent(`is ${status}, yet still holds a runner`);
  }

  return assignment.history;
};

export const stackCheckStageOf = (stored: {
  readonly status: StackCheckStatus;
  readonly outcome: CheckOutcome | null;
  readonly assignment: RunnerAssignment;
}): StackCheckStage => {
  const { status, outcome, assignment } = stored;
  const mismatch = (): InconsistentStateError =>
    inconsistent(
      `is ${status} with ${outcome ? `a ${outcome.status} outcome` : 'no outcome'}`,
    );

  switch (status) {
    case 'waiting':
      if (outcome) {
        throw mismatch();
      }
      return { kind: status, assignment };
    case 'redrafting':
    case 'checked':
      if (outcome?.status !== 'checked') {
        throw mismatch();
      }
      return {
        kind: status,
        outcome: { ...outcome, status: outcome.status },
        history: settled(status, assignment),
      };
    case 'skipped':
      if (outcome?.status !== 'skipped') {
        throw mismatch();
      }
      return {
        kind: status,
        outcome: { ...outcome, status: outcome.status },
        history: settled(status, assignment),
      };
  }
};
