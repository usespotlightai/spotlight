import type { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentWouldStartOrStopError } from '@work/domain/exceptions/agent-would-start-or-stop.error';
import type { Station } from '@work/domain/value-objects/station.vo';

export const AgentEffects = {
  assertNoneOnAdding(at: Station | null): void {
    if ((at?.harness ?? null) !== null) {
      throw new AgentWouldStartOrStopError();
    }
  },

  assertNoneOnLeaving(
    task: Task,
    linked: readonly Task[],
    to: Station | null,
  ): void {
    const holdsUpAnother = linked.some((each) =>
      each.blockedBy.some((blocker) => blocker.equals(task.id)),
    );

    if (
      task.running ||
      task.awaitingReview ||
      task.onHold ||
      holdsUpAnother ||
      (to?.harness ?? null) !== null
    ) {
      throw new AgentWouldStartOrStopError();
    }
  },
};
