import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposalSetAlreadyOpenError } from '@memory/domain/exceptions/memory-proposal-set-already-open.error';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import { memoryDraftFailureOf } from '@memory/domain/value-objects/memory-draft-failure.vo';
import type { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { SentFolder } from '@memory/domain/value-objects/memory-set-source.vo';
import {
  proposalRowOf,
  toProposal,
} from '@memory/infrastructure/persistence/drizzle/mappers/memory-proposal.mapper';
import {
  memoryProposal,
  memoryProposalSet,
  memoryPullRequest,
} from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

type ProposalSetRow = typeof memoryProposalSet.$inferSelect;

type ProposalRow = typeof memoryProposal.$inferSelect;

type PullRequestRow = typeof memoryPullRequest.$inferSelect;

const jobOf = (row: ProposalSetRow): PendingJob | null =>
  row.drafting
    ? PendingJob.rehydrate({
        attempts: row.jobAttempts,
        nextAttemptAt: row.jobDueAt,
        waitingSince: row.waitingSince,
      })
    : null;

const toProposalSet = (
  row: ProposalSetRow,
  proposals: readonly ProposalRow[],
  pullRequests: readonly PullRequestRow[],
): MemoryProposalSet =>
  MemoryProposalSet.rehydrate({
    id: MemoryProposalSetId.of(row.id),
    taskId: TaskId.of(row.taskId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    proposals: [...proposals]
      .sort((a, b) => a.position - b.position)
      .map(toProposal),
    pullRequests: MemoryPullRequests.of(
      pullRequests.map((each) => ({
        repository: Repository.of(each.repository),
        branch: each.branch,
        number: each.number,
        url: PullRequestUrl.of(each.url),
        state: each.state,
        held: each.held,
      })),
    ),
    job: jobOf(row),
    version: row.version,
    discarded: row.discarded,
    failures: row.draftFailures.map((each) =>
      memoryDraftFailureOf({
        repository: Repository.of(each.repository),
        reason: each.reason,
        at: new Date(each.at),
      }),
    ),
  });

const jobColumns = (set: MemoryProposalSet) => ({
  discarded: set.isDiscarded,
  draftFailures: set.failures.map((each) => ({
    repository: each.repository.value,
    reason: each.reason,
    at: each.at.toISOString(),
  })),
  drafting: set.job !== null,
  stalled: set.stalled,
  jobAttempts: set.job?.attempts ?? 0,
  jobDueAt: set.job?.nextAttemptAt ?? null,
  waitingSince: set.job?.waitingSince ?? null,
});

@Injectable()
export class DrizzleMemoryProposalSetRepository implements MemoryProposalSetRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: MemoryProposalSet): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(memoryProposalSet)
        .values({
          id: added.id.value,
          taskId: added.taskId.value,
          workspaceId: added.workspaceId.value,
          version: added.version,
          ...jobColumns(added),
        })
        .onConflictDoNothing({ target: memoryProposalSet.taskId })
        .returning({ id: memoryProposalSet.id });

      if (written.length === 0) {
        throw new MemoryProposalSetAlreadyOpenError(added.taskId.value);
      }

      await this.childrenReplaced(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: MemoryProposalSet): Promise<void> {
    if (saved.isDeleted) {
      return this.removed(saved);
    }

    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(memoryProposalSet)
        .set({ version: saved.version + 1, ...jobColumns(saved) })
        .where(
          and(
            eq(memoryProposalSet.id, saved.id.value),
            eq(memoryProposalSet.version, saved.version),
          ),
        )
        .returning({ id: memoryProposalSet.id });

      if (written.length === 0) {
        throw new MemoryProposalSetVersionConflictError(saved.id.value);
      }

      await this.childrenReplaced(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  withId(id: MemoryProposalSetId): Promise<MemoryProposalSet | null> {
    return this.first(eq(memoryProposalSet.id, id.value));
  }

  forTask(taskId: TaskId): Promise<MemoryProposalSet | null> {
    return this.first(eq(memoryProposalSet.taskId, taskId.value));
  }

  async forTaskLocked(taskId: TaskId): Promise<MemoryProposalSet | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(memoryProposalSet)
        .where(eq(memoryProposalSet.taskId, taskId.value))
        .limit(1)
        .for('update'),
    );

    return row ? this.withChildren(row) : null;
  }

  async holdingProposals(
    ids: readonly MemoryProposalId[],
  ): Promise<readonly MemoryProposalSet[]> {
    if (ids.length === 0) {
      return [];
    }

    const sets = await this.context.db
      .selectDistinct({ id: memoryProposal.setId })
      .from(memoryProposal)
      .where(
        inArray(
          memoryProposal.id,
          ids.map((each) => each.value),
        ),
      );

    return this.allOf(sets.map((each) => each.id));
  }

  async holding(url: PullRequestUrl): Promise<readonly MemoryProposalSet[]> {
    const ids = await this.context.db
      .selectDistinct({ id: memoryPullRequest.setId })
      .from(memoryPullRequest)
      .where(eq(memoryPullRequest.url, url.value));

    return this.allOf(ids.map((each) => each.id));
  }

  async stalled(): Promise<readonly MemoryProposalSet[]> {
    const ids = await this.context.db
      .select({ id: memoryProposalSet.id })
      .from(memoryProposalSet)
      .where(eq(memoryProposalSet.stalled, true));

    return this.allOf(ids.map((each) => each.id));
  }

  async waitingForFolderIn(
    teamId: TeamId,
  ): Promise<readonly MemoryProposalSet[]> {
    const ids = await this.context.db
      .selectDistinct({ id: memoryProposal.setId })
      .from(memoryProposal)
      .innerJoin(
        memoryProposalSet,
        eq(memoryProposalSet.id, memoryProposal.setId),
      )
      .where(
        and(
          eq(memoryProposal.teamId, teamId.value),
          or(
            eq(memoryProposal.unwritable, true),
            and(
              eq(memoryProposal.state, 'accepted'),
              eq(memoryProposalSet.drafting, true),
            ),
          ),
        ),
      );

    return this.allOf(ids.map((each) => each.id));
  }

  async pendingIn(teamId: TeamId): Promise<readonly MemoryProposalSet[]> {
    const ids = await this.context.db
      .selectDistinct({ id: memoryProposal.setId })
      .from(memoryProposal)
      .where(
        and(
          eq(memoryProposal.teamId, teamId.value),
          inArray(memoryProposal.state, ['proposed', 'accepted', 'opened']),
        ),
      );

    return this.allOf(ids.map((each) => each.id));
  }

  async withOpenPullRequests(): Promise<readonly MemoryProposalSet[]> {
    const ids = await this.context.db
      .selectDistinct({ id: memoryPullRequest.setId })
      .from(memoryPullRequest)
      .where(eq(memoryPullRequest.state, 'open'));

    return this.allOf(ids.map((each) => each.id));
  }

  async writtenTo(
    setId: MemorySetId,
    folder: SentFolder | null,
  ): Promise<readonly MemoryProposalSet[]> {
    const ids = await this.context.db
      .selectDistinct({ id: memoryProposal.setId })
      .from(memoryProposal)
      .innerJoin(
        memoryProposalSet,
        eq(memoryProposalSet.id, memoryProposal.setId),
      )
      .where(
        and(
          // In the words of the partial indexes, so the planner can use them.
          sql`${memoryProposal.state} in ('opened', 'merged') and not ${memoryProposal.applied}`,
          folder
            ? and(
                eq(memoryProposalSet.workspaceId, folder.workspaceId.value),
                or(
                  eq(memoryProposal.writtenSetId, setId.value),
                  and(
                    sql`lower(${memoryProposal.pullRequestRepository}) = lower(${folder.source.repository.value})`,
                    eq(memoryProposal.writtenFolder, folder.source.path),
                  ),
                ),
              )
            : eq(memoryProposal.writtenSetId, setId.value),
        ),
      );

    return this.allOf(ids.map((each) => each.id));
  }

  async nextDueJob(now: Date): Promise<MemoryProposalSet | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(memoryProposalSet)
        .where(
          and(
            eq(memoryProposalSet.drafting, true),
            or(
              isNull(memoryProposalSet.jobDueAt),
              lte(memoryProposalSet.jobDueAt, now),
            ),
          ),
        )
        .orderBy(asc(memoryProposalSet.jobDueAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? this.withChildren(row) : null;
  }

  private async allOf(
    ids: readonly string[],
  ): Promise<readonly MemoryProposalSet[]> {
    if (ids.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(memoryProposalSet)
      .where(inArray(memoryProposalSet.id, [...ids]));

    return this.withChildrenOf(rows);
  }

  private async first(where: SQL): Promise<MemoryProposalSet | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(memoryProposalSet)
        .where(where)
        .limit(1),
    );

    return row ? this.withChildren(row) : null;
  }

  private async childrenReplaced(set: MemoryProposalSet): Promise<void> {
    await this.context.db
      .delete(memoryProposal)
      .where(eq(memoryProposal.setId, set.id.value));
    await this.context.db
      .delete(memoryPullRequest)
      .where(eq(memoryPullRequest.setId, set.id.value));

    const proposals = set.proposals.map((each, position) =>
      proposalRowOf(set.id.value, each, position),
    );
    const pullRequests = set.pullRequests.all.map((each) => ({
      setId: set.id.value,
      repository: each.repository.value,
      branch: each.branch,
      number: each.number,
      url: each.url.value,
      state: each.state,
      held: each.held,
    }));

    if (proposals.length > 0) {
      await this.context.db.insert(memoryProposal).values(proposals);
    }

    if (pullRequests.length > 0) {
      await this.context.db.insert(memoryPullRequest).values(pullRequests);
    }
  }

  private async removed(removed: MemoryProposalSet): Promise<void> {
    const gone = await this.context.db
      .delete(memoryProposalSet)
      .where(
        and(
          eq(memoryProposalSet.id, removed.id.value),
          eq(memoryProposalSet.version, removed.version),
        ),
      )
      .returning({ id: memoryProposalSet.id });

    if (gone.length === 0) {
      throw new MemoryProposalSetVersionConflictError(removed.id.value);
    }
  }

  private async withChildren(row: ProposalSetRow): Promise<MemoryProposalSet> {
    const set = firstOf(await this.withChildrenOf([row]));

    if (!set) {
      throw new InconsistentStateError(
        'memory proposal set',
        'lost its row while its children were read',
      );
    }

    return set;
  }

  private async withChildrenOf(
    rows: readonly ProposalSetRow[],
  ): Promise<MemoryProposalSet[]> {
    const ids = rows.map((row) => row.id);
    const proposals = await this.context.db
      .select()
      .from(memoryProposal)
      .where(inArray(memoryProposal.setId, ids));
    const pullRequests = await this.context.db
      .select()
      .from(memoryPullRequest)
      .where(inArray(memoryPullRequest.setId, ids));

    return rows.map((row) =>
      toProposalSet(
        row,
        proposals.filter((each) => each.setId === row.id),
        pullRequests.filter((each) => each.setId === row.id),
      ),
    );
  }
}
