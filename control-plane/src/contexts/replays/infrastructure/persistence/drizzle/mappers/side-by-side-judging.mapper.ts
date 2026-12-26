import { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import { judgingProgressOf } from '@replays/infrastructure/persistence/drizzle/mappers/judging-progress.mapper';
import type { sideBySideJudging } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type SideBySideJudgingRow = typeof sideBySideJudging.$inferSelect;

const failureOf = (row: SideBySideJudgingRow): JudgingFailure | null => {
  if ((row.failure === null) !== (row.failedAt === null)) {
    throw new InconsistentStateError(
      'side-by-side judging',
      'failed without saying when, or says when without a failure',
    );
  }

  return row.failure && row.failedAt
    ? JudgingFailure.of(row.failure, row.failedAt)
    : null;
};

export const toSideBySideJudging = (
  row: SideBySideJudgingRow,
): SideBySideJudging =>
  SideBySideJudging.rehydrate({
    runId: RunId.of(row.runId),
    otherRunId: RunId.of(row.otherRunId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    criteria: JudgeCriteria.of({
      claims: row.claims,
      passThreshold: row.passThreshold,
      mustHold: row.mustHold,
    }),
    reference: RunId.of(row.referenceRunId),
    referenceStacks: row.referenceStacks,
    judgedBy: row.judgedBy,
    order: row.shownOrder,
    queuedAt: row.queuedAt,
    progress: judgingProgressOf('side-by-side judging', {
      job: row.pending
        ? PendingJob.rehydrate({
            attempts: row.jobAttempts,
            nextAttemptAt: row.jobDueAt,
            waitingSince: row.waitingSince,
          })
        : null,
      judgedAt: row.judgedAt,
      failure: failureOf(row),
    }),
    version: row.version,
  });

// Every column, so that one the table gains cannot be read without being written.
export const sideBySideJudgingRow = (
  judging: SideBySideJudging,
): SideBySideJudgingRow => ({
  runId: judging.runId.value,
  otherRunId: judging.otherRunId.value,
  workspaceId: judging.workspaceId.value,
  teamId: judging.teamId.value,
  claims: [...judging.criteria.claims],
  passThreshold: judging.criteria.passThreshold,
  mustHold: [...judging.criteria.mustHold],
  referenceRunId: judging.reference.value,
  referenceStacks: [...judging.referenceStacks],
  judgedBy: judging.judgedBy,
  shownOrder: judging.order,
  queuedAt: judging.queuedAt,
  pending: judging.job !== null,
  jobAttempts: judging.job?.attempts ?? 0,
  jobDueAt: judging.job?.nextAttemptAt ?? null,
  waitingSince: judging.job?.waitingSince ?? null,
  judgedAt: judging.judgedAt,
  failure: judging.failure?.code ?? null,
  failedAt: judging.failure?.at ?? null,
  version: judging.version,
});
