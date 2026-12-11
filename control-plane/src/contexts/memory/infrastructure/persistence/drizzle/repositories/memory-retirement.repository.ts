import {
  MemoryRetirement,
  type MemoryRetirementStage,
  type RetirementPullRequest,
} from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemoryRetirementAlreadyWaitingError } from '@memory/domain/exceptions/memory-retirement-already-waiting.error';
import { MemoryRetirementVersionConflictError } from '@memory/domain/exceptions/memory-retirement-version-conflict.error';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { memoryRetirement } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
} from 'drizzle-orm';

type Row = typeof memoryRetirement.$inferSelect;

const pullRequestOf = (row: Row): RetirementPullRequest | null =>
  row.pullRequestNumber !== null && nonEmpty(row.pullRequestUrl)
    ? {
        number: row.pullRequestNumber,
        url: PullRequestUrl.of(row.pullRequestUrl),
      }
    : null;

const stageOf = (row: Row): MemoryRetirementStage => {
  const pullRequest = pullRequestOf(row);
  const malformed = (): InconsistentStateError =>
    new InconsistentStateError(
      'memory retirement',
      `is ${row.state} without what that state needs`,
    );

  switch (row.state) {
    case 'proposed':
      return {
        kind: 'proposed',
        job: PendingJob.rehydrate({
          attempts: row.jobAttempts,
          nextAttemptAt: row.jobDueAt,
          waitingSince: row.waitingSince,
        }),
      };
    case 'opened':
      if (!pullRequest) {
        throw malformed();
      }
      return { kind: 'opened', pullRequest };
    case 'merged':
      if (!pullRequest || !row.settledAt) {
        throw malformed();
      }
      return { kind: 'merged', pullRequest, at: row.settledAt };
    case 'closed':
      if (!row.settledAt) {
        throw malformed();
      }
      return {
        kind: 'closed',
        pullRequest,
        at: row.settledAt,
      };
  }
};

const rehydrated = (row: Row): MemoryRetirement =>
  MemoryRetirement.rehydrate({
    id: MemoryRetirementId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    setId: MemorySetId.of(row.setId),
    name: MemoryName.of(row.name),
    key: MemoryKey.parse(row.key),
    revisionId: MemoryRevisionId.of(row.revisionId),
    reason: row.reason,
    repository: Repository.of(row.repository),
    path: row.path,
    proposedAt: row.proposedAt,
    stage: stageOf(row),
    version: row.version,
  });

const columnsOf = (retirement: MemoryRetirement) => {
  const { stage, pullRequest, job } = retirement;

  return {
    state: stage.kind,
    pullRequestNumber: pullRequest?.number ?? null,
    pullRequestUrl: pullRequest?.url.value ?? null,
    settledAt:
      stage.kind === 'merged' || stage.kind === 'closed' ? stage.at : null,
    jobAttempts: job?.attempts ?? 0,
    jobDueAt: job?.nextAttemptAt ?? null,
    waitingSince: job?.waitingSince ?? null,
  };
};

@Injectable()
export class DrizzleMemoryRetirements implements MemoryRetirementRepository {
  constructor(private readonly context: DrizzleContext) {}

  async withId(id: MemoryRetirementId): Promise<MemoryRetirement | null> {
    return firstOf(await this.where(eq(memoryRetirement.id, id.value))) ?? null;
  }

  async withIdLocked(id: MemoryRetirementId): Promise<MemoryRetirement | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(memoryRetirement)
        .where(eq(memoryRetirement.id, id.value))
        .for('update'),
    );

    return row ? rehydrated(row) : null;
  }

  async latestOf(
    teamId: TeamId,
    revisions: readonly MemoryRevisionId[],
  ): Promise<readonly MemoryRetirement[]> {
    if (revisions.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .selectDistinctOn([memoryRetirement.revisionId])
      .from(memoryRetirement)
      .where(
        and(
          eq(memoryRetirement.teamId, teamId.value),
          inArray(
            memoryRetirement.revisionId,
            revisions.map((each) => each.value),
          ),
        ),
      )
      .orderBy(
        asc(memoryRetirement.revisionId),
        desc(memoryRetirement.proposedAt),
      );

    return rows.map(rehydrated);
  }

  openedIn(url: PullRequestUrl): Promise<readonly MemoryRetirement[]> {
    return this.where(
      and(
        eq(memoryRetirement.pullRequestUrl, url.value),
        eq(memoryRetirement.state, 'opened'),
      ),
    );
  }

  openedFor(setId: MemorySetId): Promise<readonly MemoryRetirement[]> {
    return this.where(
      and(
        eq(memoryRetirement.setId, setId.value),
        eq(memoryRetirement.state, 'opened'),
      ),
    );
  }

  opened(): Promise<readonly MemoryRetirement[]> {
    return this.where(eq(memoryRetirement.state, 'opened'));
  }

  async nextDueJob(now: Date): Promise<MemoryRetirement | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(memoryRetirement)
        .where(
          and(
            eq(memoryRetirement.state, 'proposed'),
            or(
              isNull(memoryRetirement.jobDueAt),
              lte(memoryRetirement.jobDueAt, now),
            ),
          ),
        )
        .orderBy(asc(memoryRetirement.jobDueAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? rehydrated(row) : null;
  }

  async save(retirement: MemoryRetirement): Promise<void> {
    if (retirement.isNew) {
      await this.inserted(retirement);
      return;
    }

    const touched = await this.context.db
      .update(memoryRetirement)
      .set({ ...columnsOf(retirement), version: retirement.version + 1 })
      .where(
        and(
          eq(memoryRetirement.id, retirement.id.value),
          eq(memoryRetirement.version, retirement.version),
        ),
      )
      .returning({ id: memoryRetirement.id });

    if (touched.length === 0) {
      throw new MemoryRetirementVersionConflictError(retirement.id.value);
    }
  }

  private async inserted(retirement: MemoryRetirement): Promise<void> {
    try {
      await this.context.db.insert(memoryRetirement).values({
        id: retirement.id.value,
        workspaceId: retirement.workspaceId.value,
        teamId: retirement.teamId.value,
        setId: retirement.setId.value,
        name: retirement.name.value,
        key: retirement.key.value,
        revisionId: retirement.revisionId.value,
        reason: retirement.reason,
        proposedAt: retirement.proposedAt,
        repository: retirement.repository.value,
        path: retirement.path,
        ...columnsOf(retirement),
        version: 1,
      });
    } catch (error) {
      if (violates(error, UNIQUE_VIOLATION, 'memory_retirement_waiting_idx')) {
        throw new MemoryRetirementAlreadyWaitingError(
          retirement.revisionId.value,
        );
      }
      throw error;
    }
  }

  private async where(
    where: SQL | undefined,
  ): Promise<readonly MemoryRetirement[]> {
    return (
      await this.context.db.select().from(memoryRetirement).where(where)
    ).map(rehydrated);
  }
}
