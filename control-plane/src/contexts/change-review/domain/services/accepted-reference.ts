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

  if (pushed.length === 0) {
    return [];
  }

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
