import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  latestShownPerRepository,
  type ShownStack,
} from '@change-review/domain/services/shown-stacks';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';

const shownOf = (stack: ChangeStack): ShownStack => ({
  id: stack.id.value,
  startedAt: stack.startedAt,
  repository: stack.repository,
  state: stack.state,
});

/**
 * The stacks that hold the change people accepted for a run: per repository,
 * the last push to the task after the run, or else the run's own newest
 * stack. Only runs a person accepted are asked for, so with no push the run's
 * own change is the one they accepted, as the agent made it. The judge is told
 * which of the two it compares with.
 */
export const acceptedReferenceOf = (
  ran: readonly ChangeStack[],
  ofTask: readonly ChangeStack[],
): ChangeStack[] => {
  if (ran.length === 0) {
    return [];
  }

  const ranAt = Math.min(...ran.map((each) => each.startedAt.getTime()));
  const pushed = latestShownPerRepository(
    ofTask.filter(
      (each) => each.origin.kind === 'push' && each.startedAt.getTime() > ranAt,
    ),
    shownOf,
  );

  return [
    ...pushed,
    ...latestShownPerRepository(ran, shownOf).filter(
      (each) =>
        !pushed.some((push) =>
          RepositoryName.same(push.repository, each.repository),
        ),
    ),
  ];
};
