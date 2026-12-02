import type { MeasuredRun } from '@insights/domain/services/change-outcome-verdicts';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface FollowUpSpan {
  readonly taskId: TaskId;
  readonly after: Date;
  readonly before: Date;
}

const labelledAt = (fact: RunFact): Date =>
  fact.actions.decidingAction?.at ??
  fact.pullRequest?.closedAt ??
  fact.end.endedAt;

export const followUpSpanOf = (fact: RunFact): FollowUpSpan | null =>
  fact.humanLabel
    ? { taskId: fact.taskId, after: fact.end.endedAt, before: labelledAt(fact) }
    : null;

const LABEL_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

export const labelWaitEnd = (fact: RunFact, now: Date): Date | null => {
  const ends = new Date(fact.end.endedAt.getTime() + LABEL_WAIT_MS);

  return fact.humanLabel === null &&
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
  const label = fact.humanLabel;

  if (!label) {
    return null;
  }

  return {
    runId: fact.runId,
    beganAt: fact.end.beganAt,
    size: fact.size,
    followUps,
    sentBackOrHeld: !label.passes,
    accepted: label.passes,
    cost: fact.usage?.spend ?? null,
    asked: fact.asked,
    runTimeMs: fact.end.endedAt.getTime() - fact.end.beganAt.getTime(),
  };
};
