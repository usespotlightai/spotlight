import type { MeasuredRun } from '@insights/domain/services/change-outcome-verdicts';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface FollowUpSpan {
  readonly taskId: TaskId;
  readonly after: Date;
  readonly before: Date;
}

// A run that handed its work on was decided as it ended: what follows belongs to the next station.
const labelledAt = (fact: RunFact): Date =>
  fact.humanLabel === null
    ? fact.end.endedAt
    : (fact.actions.decidingAction?.at ??
      fact.pullRequest?.closedAt ??
      fact.end.endedAt);

export const followUpSpanOf = (fact: RunFact): FollowUpSpan | null =>
  fact.stationVerdict === null
    ? null
    : {
        taskId: fact.taskId,
        after: fact.end.endedAt,
        before: labelledAt(fact),
      };

const LABEL_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

export const labelWaitEnd = (fact: RunFact, now: Date): Date | null => {
  const ends = new Date(fact.end.endedAt.getTime() + LABEL_WAIT_MS);

  return fact.stationVerdict === null &&
    fact.followedAt === null &&
    !fact.taskPullRequestsFinished &&
    now.getTime() < ends.getTime()
    ? ends
    : null;
};

export const measuredRunOf = (
  fact: RunFact,
  followUps: number,
): MeasuredRun | null => {
  const verdict = fact.stationVerdict;

  if (verdict === null) {
    return null;
  }

  return {
    runId: fact.runId,
    beganAt: fact.end.beganAt,
    size: fact.size,
    followUps,
    sentBackOrHeld: !verdict,
    succeeded: verdict,
    cost: fact.usage?.spend ?? null,
    asked: fact.asked,
    runTimeMs: fact.end.endedAt.getTime() - fact.end.beganAt.getTime(),
  };
};
