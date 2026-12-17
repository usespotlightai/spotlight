import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  latestShownPerRepository,
  type ShownStack,
} from '@change-review/domain/services/shown-stacks';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';

const shownOf = (stack: ChangeStack): ShownStack => ({
  id: stack.id.value,
  startedAt: stack.startedAt,
  repository: stack.repository,
  state: stack.state,
});

// When the first other run of the task handed in its change after the run: a push after it fixes that run's work, not this one's.
const nextRunAfter = (
  ran: readonly ChangeStack[],
  ofTask: readonly ChangeStack[],
  ranAt: number,
): number => {
  const own = ran.flatMap((each) => StackOrigin.runOf(each.origin) ?? []);

  return Math.min(
    ...ofTask.flatMap((each) => {
      const run = StackOrigin.runOf(each.origin);

      return run !== null &&
        !each.trial &&
        each.startedAt.getTime() > ranAt &&
        !own.some((id) => id.equals(run))
        ? [each.startedAt.getTime()]
        : [];
    }),
  );
};

/**
 * The stacks that hold the change people accepted for a run: per repository,
 * the last push to the task after the run and before the task's next run
 * handed in its change, or else the run's own newest stack. Only runs a person
 * accepted are asked for, so with no push the run's own change is the one they
 * accepted, as the agent made it. A push after a later run fixes up that run's
 * work, as a changelog entry added once the task was reviewed, so it is never
 * this run's reference. The judge is told which of the two it compares with.
 */
export const acceptedReferenceOf = (
  ran: readonly ChangeStack[],
  ofTask: readonly ChangeStack[],
): ChangeStack[] => {
  if (ran.length === 0) {
    return [];
  }

  const ranAt = Math.min(...ran.map((each) => each.startedAt.getTime()));
  const nextAt = nextRunAfter(ran, ofTask, ranAt);
  const pushed = latestShownPerRepository(
    ofTask.filter(
      (each) =>
        each.origin.kind === 'push' &&
        each.startedAt.getTime() > ranAt &&
        each.startedAt.getTime() < nextAt,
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
