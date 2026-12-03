import { DuplicateCheck } from '@memory/domain/aggregates/duplicate-check.aggregate';
import { DuplicateCheckVersionConflictError } from '@memory/domain/exceptions/duplicate-check-version-conflict.error';
import type { DuplicateCheckRepository } from '@memory/domain/repositories/duplicate-check.repository';
import { DuplicateQuestion } from '@memory/domain/value-objects/duplicate-question.vo';
import { toDuplicateCheck } from '@memory/infrastructure/persistence/drizzle/mappers/duplicate-check.mapper';
import {
  duplicateCheck,
  type DuplicateQuestionColumn,
} from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';

const questionColumn = (
  question: DuplicateQuestion | null,
): DuplicateQuestionColumn | null =>
  question && {
    proposals: question.proposals.map((each) => ({
      ref: each.ref,
      proposal: each.proposal.value,
      kind: each.kind,
      body: each.body,
      where: each.where,
      candidates: each.candidates.map((id) => id.value),
    })),
    memories: question.memories.map((each) => ({
      memory: each.memory.value,
      handle: each.handle.number,
      kind: each.kind,
      body: each.body,
      where: each.where,
    })),
  };

const checkColumns = (check: DuplicateCheck) => ({
  state: check.state,
  jobAttempts: check.job.attempts,
  jobDueAt: check.job.nextAttemptAt,
  waitingSince: check.job.waitingSince,
  question: questionColumn(check.question),
  verdicts: check.verdicts.map((each) => ({
    proposal: each.proposal.value,
    repeats: each.repeats?.value ?? null,
    reason: each.reason,
  })),
});

@Injectable()
export class DrizzleDuplicateCheckRepository implements DuplicateCheckRepository {
  constructor(private readonly context: DrizzleContext) {}

  async of(runId: RunId): Promise<DuplicateCheck | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(duplicateCheck)
        .where(eq(duplicateCheck.runId, runId.value)),
    );

    return row !== undefined ? toDuplicateCheck(row) : null;
  }

  async ofTask(taskId: TaskId): Promise<readonly DuplicateCheck[]> {
    const rows = await this.context.db
      .select()
      .from(duplicateCheck)
      .where(eq(duplicateCheck.taskId, taskId.value));

    return rows.map(toDuplicateCheck);
  }

  async ofTeam(teamId: TeamId): Promise<readonly DuplicateCheck[]> {
    const rows = await this.context.db
      .select()
      .from(duplicateCheck)
      .where(eq(duplicateCheck.teamId, teamId.value));

    return rows.map(toDuplicateCheck);
  }

  async add(added: DuplicateCheck): Promise<void> {
    const inserted = firstOf(
      await this.context.db
        .insert(duplicateCheck)
        .values({
          runId: added.runId.value,
          workspaceId: added.workspaceId.value,
          teamId: added.teamId.value,
          taskId: added.taskId.value,
          setId: added.setId.value,
          createdAt: added.createdAt,
          version: added.version,
          ...checkColumns(added),
        })
        .onConflictDoNothing({ target: duplicateCheck.runId })
        .returning({ runId: duplicateCheck.runId }),
    );

    if (inserted === undefined) {
      throw new DuplicateCheckVersionConflictError(added.runId.value);
    }
  }

  async save(saved: DuplicateCheck): Promise<void> {
    if (saved.isDeleted) {
      return this.removed(saved);
    }

    const written = await this.context.db
      .update(duplicateCheck)
      .set({ version: saved.version + 1, ...checkColumns(saved) })
      .where(
        and(
          eq(duplicateCheck.runId, saved.runId.value),
          eq(duplicateCheck.version, saved.version),
        ),
      )
      .returning({ runId: duplicateCheck.runId });

    if (written.length === 0) {
      throw new DuplicateCheckVersionConflictError(saved.runId.value);
    }
  }

  private async removed(removed: DuplicateCheck): Promise<void> {
    const deleted = await this.context.db
      .delete(duplicateCheck)
      .where(
        and(
          eq(duplicateCheck.runId, removed.runId.value),
          eq(duplicateCheck.version, removed.version),
        ),
      )
      .returning({ runId: duplicateCheck.runId });

    if (deleted.length === 0) {
      throw new DuplicateCheckVersionConflictError(removed.runId.value);
    }
  }

  async nextDue(now: Date): Promise<DuplicateCheck | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(duplicateCheck)
        .where(
          and(
            eq(duplicateCheck.state, 'pending'),
            or(
              isNull(duplicateCheck.jobDueAt),
              lte(duplicateCheck.jobDueAt, now),
            ),
          ),
        )
        .orderBy(asc(duplicateCheck.createdAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row !== undefined ? toDuplicateCheck(row) : null;
  }
}
