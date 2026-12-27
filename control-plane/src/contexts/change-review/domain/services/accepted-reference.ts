import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  latestShownPerRepository,
  type ShownStack,
} from '@change-review/domain/services/shown-stacks';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const shownOf = (stack: ChangeStack): ShownStack => ({
  id: stack.id.value,
  startedAt: stack.startedAt,
  repository: stack.repository,
  state: stack.state,
  failure: stack.failure,
});

// When the first later run of the task that changed work of its own handed in its change: a push after it fixes that
// run's work, not this one's. A run that only read the branch, as a review, leaves the window open.
const nextChangeAfter = (
  ran: readonly ChangeStack[],
  ofTask: readonly ChangeStack[],
  ranAt: number,
  changedRuns: ReadonlySet<string>,
): number =>
  Math.min(
    ...laterRunStacksOf(ran, ofTask, ranAt).flatMap((each) =>
      changedRuns.has(StackOrigin.runOf(each.origin)?.value ?? '')
        ? [each.startedAt.getTime()]
        : [],
    ),
  );

const startOf = (ran: readonly ChangeStack[]): number =>
  Math.min(...ran.map((each) => each.startedAt.getTime()));

const laterRunStacksOf = (
  ran: readonly ChangeStack[],
  ofTask: readonly ChangeStack[],
  ranAt: number,
): ChangeStack[] => {
  const own = ran.flatMap((each) => StackOrigin.runOf(each.origin) ?? []);

  return ofTask.filter((each) => {
    const run = StackOrigin.runOf(each.origin);

    return (
      run !== null &&
      !each.trial &&
      each.startedAt.getTime() > ranAt &&
      !own.some((id) => id.equals(run))
    );
  });
};

/** The other runs of the task that handed in a change after the run, whose own change decides where its pushes end. */
export const laterRunsOf = (
  ran: readonly ChangeStack[],
  ofTask: readonly ChangeStack[],
): RunId[] => {
  if (ran.length === 0) {
    return [];
  }

  const runs = laterRunStacksOf(ran, ofTask, startOf(ran)).flatMap(
    (each) => StackOrigin.runOf(each.origin) ?? [],
  );

  return runs.filter(
    (run, at) => runs.findIndex((each) => each.equals(run)) === at,
  );
};

/**
 * The stacks that hold the change people accepted for a run: per repository,
 * the last push to the task after the run and before a later run that changed
 * work of its own handed in its change, or else the run's own newest stack.
 * Only runs a person accepted are asked for, so with no push the run's own
 * change is the one they accepted, as the agent made it. A push after a later
 * run that changed work fixes up that run's work, so it is never this run's
 * reference; a person's fix after a review that only read the branch still is.
 * The judge is told which of the two it compares with. A change too large to
 * stack is no reference, and neither is an older one in its place.
 */
export const acceptedReferenceOf = (
  ran: readonly ChangeStack[],
  ofTask: readonly ChangeStack[],
  changedRuns: ReadonlySet<string>,
): ChangeStack[] => {
  if (ran.length === 0) {
    return [];
  }

  const ranAt = startOf(ran);
  const nextAt = nextChangeAfter(ran, ofTask, ranAt, changedRuns);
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
  ].filter((each) => each.failure !== 'too-large');
};
