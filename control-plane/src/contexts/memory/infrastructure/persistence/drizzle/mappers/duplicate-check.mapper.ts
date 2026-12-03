import {
  DuplicateCheck,
  type DuplicateCheckStage,
} from '@memory/domain/aggregates/duplicate-check.aggregate';
import { DuplicateQuestion } from '@memory/domain/value-objects/duplicate-question.vo';
import { DuplicateVerdict } from '@memory/domain/value-objects/duplicate-verdict.vo';
import { MemoryHandle } from '@memory/domain/value-objects/memory-handle.vo';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import type {
  duplicateCheck,
  DuplicateQuestionColumn,
} from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type CheckRow = typeof duplicateCheck.$inferSelect;

const questionOf = (
  column: DuplicateQuestionColumn | null,
): DuplicateQuestion | null =>
  column &&
  DuplicateQuestion.of({
    proposals: column.proposals.map((each) => ({
      ref: each.ref,
      proposal: MemoryId.of(each.proposal),
      kind: each.kind,
      body: each.body,
      where: each.where,
      candidates: each.candidates.map((id) => MemoryId.of(id)),
    })),
    memories: column.memories.map((each) => ({
      memory: MemoryId.of(each.memory),
      handle: MemoryHandle.of(each.handle),
      kind: each.kind,
      body: each.body,
      where: each.where,
    })),
  });

const stageOf = (row: CheckRow): DuplicateCheckStage => {
  const verdicts = row.verdicts.map((each) =>
    DuplicateVerdict.of({
      proposal: MemoryId.of(each.proposal),
      repeats: each.repeats === null ? null : MemoryId.of(each.repeats),
      reason: each.reason,
    }),
  );

  if (row.state === 'compared') {
    return { kind: 'compared', verdicts };
  }

  if (verdicts.length > 0) {
    throw new InconsistentStateError(
      'duplicate check',
      'has verdicts it did not ask for',
    );
  }

  return { kind: row.state };
};

export const toDuplicateCheck = (row: CheckRow): DuplicateCheck =>
  DuplicateCheck.rehydrate({
    runId: RunId.of(row.runId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    taskId: TaskId.of(row.taskId),
    setId: MemoryProposalSetId.of(row.setId),
    createdAt: row.createdAt,
    stage: stageOf(row),
    job: PendingJob.rehydrate({
      attempts: row.jobAttempts,
      nextAttemptAt: row.jobDueAt,
      waitingSince: row.waitingSince,
    }),
    question: questionOf(row.question),
    version: row.version,
  });
