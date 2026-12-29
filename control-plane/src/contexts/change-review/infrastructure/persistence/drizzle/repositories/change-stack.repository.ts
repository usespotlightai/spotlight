import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackVersionConflictError } from '@change-review/domain/exceptions/change-stack-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { DraftingJob } from '@change-review/domain/value-objects/drafting-job.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { StackInLine } from '@change-review/domain/value-objects/stack-in-line.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { StackProblem } from '@change-review/domain/value-objects/stack-problem.vo';
import {
  binaryPatchRows,
  cohortRows,
  cohortsOf,
  diffOf,
  factRows,
  factsOf,
  fileRows,
  stageOf,
  removedOf,
} from '@change-review/infrastructure/persistence/drizzle/mappers/change-stack.mapper';
import type { StoredStackProblem } from '@change-review/infrastructure/persistence/drizzle/schemas/change-stack.rows';
import { changeStack } from '@change-review/infrastructure/persistence/drizzle/schemas/change-stack.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, inArray, isNull, lte, or } from 'drizzle-orm';

type Row = typeof changeStack.$inferSelect;

const problemRow = (problem: StackProblem): StoredStackProblem => ({
  code: problem.code,
  message: problem.message,
});

const usageRow = (usage: ModelUsage) => ({
  calls: usage.calls,
  inputTokens: usage.inputTokens,
  outputTokens: usage.outputTokens,
  costs: usage.costs.map((each) => ({ ...each })),
  unpriced: usage.unpriced,
});

const baseOf = (raw: string): CommitSha => {
  const sha = CommitSha.parsed(raw);

  if (!sha) {
    throw new InconsistentStateError(
      'change stack',
      'has a base that is not a commit hash',
    );
  }

  return sha;
};

const originOf = (row: Row): StackOrigin => {
  if (nonEmpty(row.runId)) {
    return StackOrigin.run(RunId.of(row.runId));
  }

  const head = nonEmpty(row.pushedHead)
    ? CommitSha.parsed(row.pushedHead)
    : null;

  if (!head) {
    throw new InconsistentStateError(
      'change stack',
      'has neither a run nor a pushed head',
    );
  }

  return StackOrigin.push(head, Pusher.of(row.pushedBy));
};

// What tells where a stack stands on its way to a session: none of the columns that grow with its change.
const IN_LINE = {
  id: changeStack.id,
  workspaceId: changeStack.workspaceId,
  runId: changeStack.runId,
  taskId: changeStack.taskId,
  repository: changeStack.repository,
  state: changeStack.state,
  held: changeStack.held,
  redrafting: changeStack.redrafting,
  jobAttempts: changeStack.jobAttempts,
  jobDueAt: changeStack.jobDueAt,
  waitingSince: changeStack.waitingSince,
  sessionNumber: changeStack.sessionNumber,
};

const jobOf = (
  row: Pick<Row, 'jobAttempts' | 'jobDueAt' | 'waitingSince'>,
): PendingJob =>
  PendingJob.rehydrate({
    attempts: row.jobAttempts,
    nextAttemptAt: row.jobDueAt,
    waitingSince: row.waitingSince,
  });

const toStackInLine = (row: Pick<Row, keyof typeof IN_LINE>): StackInLine =>
  StackInLine.of({
    id: ChangeStackId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    runId: nonEmpty(row.runId) ? RunId.of(row.runId) : null,
    taskId: nonEmpty(row.taskId) ? TaskId.of(row.taskId) : null,
    repository: nonEmpty(row.repository)
      ? RepositoryName.of(row.repository)
      : null,
    state: row.state,
    held: row.held,
    redrafting: row.redrafting,
    drafting: DraftingJob.rehydrate(jobOf(row), row.sessionNumber),
  });

const toChangeStack = (row: Row): ChangeStack =>
  ChangeStack.rehydrate({
    id: ChangeStackId.of(row.id),
    origin: originOf(row),
    taskId: nonEmpty(row.taskId) ? TaskId.of(row.taskId) : null,
    teamId: nonEmpty(row.teamId) ? TeamId.of(row.teamId) : null,
    trial: row.trial,
    workspaceId: WorkspaceId.of(row.workspaceId),
    owner: row.repositoryOwner,
    repository: nonEmpty(row.repository)
      ? RepositoryName.of(row.repository)
      : null,
    base: nonEmpty(row.baseCommit) ? baseOf(row.baseCommit) : null,
    diff: diffOf(row.files, row.binaryPatches),
    facts: factsOf(row.facts),
    stage: stageOf({
      ...row,
      cohorts: cohortsOf(row.cohorts),
      removed: removedOf(row.removedLayers),
    }),
    startedAt: row.startedAt,
    job: jobOf(row),
    session: row.sessionNumber,
    request: nonEmpty(row.checkCommand)
      ? CheckRequest.of(
          row.checkCommand,
          row.checkSetup,
          RunnerPlacement.ofLabelGroups(
            row.checkPlacement,
            nonEmpty(row.checkPlacementImage)
              ? RunnerImage.of(row.checkPlacementImage)
              : null,
          ),
        )
      : null,
    usage: ModelUsage.rehydrate(row.usage),
    previous: nonEmpty(row.previousStackId)
      ? ChangeStackId.of(row.previousStackId)
      : null,
    problems: row.draftProblems.map((each) =>
      StackProblem.of(each.code, each.message),
    ),
    version: row.version,
  });

@Injectable()
export class DrizzleChangeStackRepository implements ChangeStackRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: ChangeStack): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.inserted(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  private async inserted(added: ChangeStack): Promise<void> {
    await this.context.db.insert(changeStack).values({
      id: added.id.value,
      runId: added.runId?.value ?? null,
      pushedHead: added.origin.kind === 'push' ? added.origin.head.value : null,
      pushedBy:
        added.origin.kind === 'push'
          ? (added.origin.pushedBy?.value ?? null)
          : null,
      taskId: added.taskId?.value ?? null,
      teamId: added.teamId?.value ?? null,
      trial: added.trial,
      workspaceId: added.workspaceId.value,
      repositoryOwner: added.owner,
      repository: added.repository?.value ?? null,
      baseCommit: added.base?.value ?? null,
      state: added.state,
      files: fileRows(added.diff.files),
      binaryPatches: binaryPatchRows(added.diff.files),
      cohorts: cohortRows(added.cohorts),
      failure: added.failure,
      startedAt: added.startedAt,
      completedAt: added.completedAt,
      facts: factRows(added.facts),
      jobAttempts: added.job.attempts,
      jobDueAt: added.job.nextAttemptAt,
      waitingSince: added.job.waitingSince,
      sessionNumber: added.session,
      checkCommand: added.request?.command ?? null,
      checkSetup: added.request?.setup ?? null,
      checkPlacement: added.request?.placement.labelGroups ?? [],
      checkPlacementImage: added.request?.placement.image?.value ?? null,
      redrafting: added.redrafting,
      pendingJob: added.hasPendingJob,
      held: added.held,
      usage: usageRow(added.usage),
      previousStackId: added.previous?.value ?? null,
      removedLayers: added.removed.map((each) => ({ ...each })),
      draftProblems: added.problems.map(problemRow),
      version: added.version,
    });
  }

  async save(saved: ChangeStack): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async stored(saved: ChangeStack): Promise<void> {
    const written = await this.context.db
      .update(changeStack)
      .set({
        version: saved.version + 1,
        state: saved.state,
        cohorts: cohortRows(saved.cohorts),
        failure: saved.failure,
        completedAt: saved.completedAt,
        jobAttempts: saved.job.attempts,
        jobDueAt: saved.job.nextAttemptAt,
        waitingSince: saved.job.waitingSince,
        sessionNumber: saved.session,
        redrafting: saved.redrafting,
        pendingJob: saved.hasPendingJob,
        held: saved.held,
        usage: usageRow(saved.usage),
        removedLayers: saved.removed.map((each) => ({ ...each })),
        draftProblems: saved.problems.map(problemRow),
      })
      .where(
        and(
          eq(changeStack.id, saved.id.value),
          eq(changeStack.version, saved.version),
        ),
      )
      .returning({ id: changeStack.id });

    if (written.length === 0) {
      throw new ChangeStackVersionConflictError(saved.id.value);
    }
  }

  async find(id: ChangeStackId): Promise<ChangeStack | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(changeStack)
        .where(eq(changeStack.id, id.value))
        .limit(1),
    );

    return row ? toChangeStack(row) : null;
  }

  async inLineWith(
    ids: readonly ChangeStackId[],
  ): Promise<readonly StackInLine[]> {
    if (ids.length === 0) {
      return [];
    }

    const { db } = this.context;
    const wanted = inArray(
      changeStack.id,
      ids.map((each) => each.value),
    );
    const tasks = db
      .select({ taskId: changeStack.taskId })
      .from(changeStack)
      .where(wanted);
    // Each half finds its rows by an index. With `or` between them, Postgres reads the whole table.
    const rows = await db
      .select(IN_LINE)
      .from(changeStack)
      .where(wanted)
      .union(
        db
          .select(IN_LINE)
          .from(changeStack)
          .where(inArray(changeStack.taskId, tasks)),
      );

    return rows.map(toStackInLine);
  }

  async ofIds(ids: readonly ChangeStackId[]): Promise<readonly ChangeStack[]> {
    const rows = await this.context.db
      .select()
      .from(changeStack)
      .where(
        inArray(
          changeStack.id,
          ids.map((each) => each.value),
        ),
      );

    return rows.map(toChangeStack);
  }

  async ofRun(runId: RunId): Promise<readonly ChangeStack[]> {
    const rows = await this.context.db
      .select()
      .from(changeStack)
      .where(eq(changeStack.runId, runId.value))
      .orderBy(asc(changeStack.startedAt), asc(changeStack.id));

    return rows.map(toChangeStack);
  }

  async nextDueJob(now: Date): Promise<ChangeStack | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(changeStack)
        .where(
          and(
            eq(changeStack.pendingJob, true),
            or(isNull(changeStack.jobDueAt), lte(changeStack.jobDueAt, now)),
          ),
        )
        .orderBy(asc(changeStack.startedAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? toChangeStack(row) : null;
  }

  async ofTask(taskId: TaskId): Promise<readonly ChangeStack[]> {
    const rows = await this.context.db
      .select()
      .from(changeStack)
      .where(eq(changeStack.taskId, taskId.value));

    return rows.map(toChangeStack);
  }

  async ofTeam(teamId: TeamId): Promise<readonly ChangeStack[]> {
    const rows = await this.context.db
      .select()
      .from(changeStack)
      .where(eq(changeStack.teamId, teamId.value));

    return rows.map(toChangeStack);
  }

  async remove(removed: ChangeStack): Promise<void> {
    await this.context.inTransaction(async () => {
      const deleted = await this.context.db
        .delete(changeStack)
        .where(
          and(
            eq(changeStack.id, removed.id.value),
            eq(changeStack.version, removed.version),
          ),
        )
        .returning({ id: changeStack.id });

      if (deleted.length === 0) {
        throw new ChangeStackVersionConflictError(removed.id.value);
      }

      await this.events.dispatch(removed.pullEvents());
    });
  }
}
