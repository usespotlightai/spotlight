import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { activeTraceparent } from '@platform/telemetry/trace-context';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunAlreadyExistsError } from '@runs/domain/exceptions/run-already-exists.error';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type {
  RunPlace,
  RunRepository,
} from '@runs/domain/repositories/run.repository';
import type {
  ClaimCursor,
  QueuedRuns,
} from '@runs/domain/services/claim-order';
import type {
  Claimant,
  SandboxRouting,
} from '@runs/domain/value-objects/claimant';
import { RequeueCount } from '@runs/domain/value-objects/requeue-count.vo';
import { RunExtensions } from '@runs/domain/value-objects/run-extensions.vo';
import { RunPolicy } from '@runs/domain/value-objects/run-policy.vo';
import { RunPriority } from '@runs/domain/value-objects/run-priority.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { LEASED_RUN_STATES } from '@runs/domain/value-objects/run-state';
import { RunTags } from '@runs/domain/value-objects/run-tags.vo';
import { RunnerSource } from '@runs/domain/value-objects/runner-source.vo';
import { StartingPoint } from '@runs/domain/value-objects/starting-point.vo';
import { TimeSpent } from '@runs/domain/value-objects/time-spent.vo';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import {
  RunWorkingCopy,
  WorkingCopyKey,
} from '@runs/domain/value-objects/working-copy-key.vo';
import { placementMatches } from '@runs/infrastructure/persistence/drizzle/placement-matches';
import {
  avoidingKeys,
  claimedAfter,
  keyOf,
  leasedRequestersAmong,
  unheldAt,
  withLeasedRequesters,
} from '@runs/infrastructure/persistence/drizzle/run-queue.sql';
import { RunRequesterPersistence } from '@runs/infrastructure/persistence/drizzle/run-requester.persistence';
import {
  placementFrom,
  workingCopiesOf,
  stageFrom,
  stageRowOf,
  storedAs,
} from '@runs/infrastructure/persistence/drizzle/run-row.persistence';
import { RunSpecPersistence } from '@runs/infrastructure/persistence/drizzle/run-spec.persistence';
import { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

const FIRST_RUNS_PER_LINE = 20;

const firstRunOf = (line: LineId, fingerprint?: WarmFingerprint): SQL => sql`(
  ${run.lineId} = ${line.value}
  AND ${fingerprint ? sql`${run.lineFingerprint} = ${fingerprint.value}` : sql`${run.lineFingerprint} IS NOT NULL`}
  AND ${run.workingCopyKey} IS NOT NULL
  AND ${run.restoreArchiveId} IS NULL
)`;

const routedBy = (routing: SandboxRouting | undefined): SQL => {
  if (!routing) {
    return sql`true`;
  }

  if ('into' in routing) {
    return sql`${keyOf} = ${routing.into.value}`;
  }

  return 'firstOfLine' in routing
    ? sql`(${firstRunOf(routing.firstOfLine, routing.fingerprint)} AND ${avoidingKeys(routing.avoiding)})`
    : avoidingKeys(routing.avoiding);
};

type Row = typeof run.$inferSelect;

interface Selected {
  readonly run: Row;
}

@Injectable()
export class DrizzleRunRepository implements RunRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: Run): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.inserted(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  private async inserted(added: Run): Promise<void> {
    await this.context
      .inSavepoint(() =>
        this.context.db.insert(run).values({
          id: added.id.value,
          workspaceId: added.workspaceId.value,
          harness: added.harness.value,
          priority: added.priority.value,
          ...orderedOf(added),
          orderFingerprint: added.orderFingerprint,
          ...stageRowOf(added.stage),
          spec: RunSpecPersistence.toRow(added.spec),
          usesSecrets: added.usesSecrets,
          injectsSecrets: added.injectsSecrets,
          placement: added.placement.labelGroups,
          placementImage: added.placement.image?.value ?? null,
          ...workingCopiesOf(added.placement),
          askedAPerson: added.askedAPerson,
          queuedAt: added.queuedAt,
          createdAt: added.createdAt,
          traceparent: activeTraceparent(),
          ...startOf(added),
          ...provisioningOf(added),
          ...ranOnOf(added),
        }),
      )
      .catch((error: unknown) => {
        if (violates(error, UNIQUE_VIOLATION, 'run_pkey')) {
          throw new RunAlreadyExistsError(added.id.value);
        }
        throw error;
      });
  }

  async claimCandidates(
    by: Claimant,
    now: Date,
    page: { readonly max: number; readonly after: ClaimCursor | null },
  ): Promise<QueuedRuns> {
    if (by.harnesses.length === 0) {
      return { waiting: [], leasedRequesters: [] };
    }

    const rows = await this.selected()
      .where(
        and(
          inArray(
            run.harness,
            by.harnesses.map((harness) => harness.value),
          ),
          eq(run.state, 'queued'),
          eq(run.workspaceId, by.workspaceId.value),
          by.claims === 'reserved'
            ? and(
                eq(run.reservedFor, by.runner.value),
                gt(run.reservedUntil, now),
              )
            : or(
                isNull(run.reservedFor),
                eq(run.reservedFor, by.runner.value),
                lte(run.reservedUntil, now),
              ),
          or(isNull(run.claimableFrom), lte(run.claimableFrom, now)),
          unheldAt(now),
          placementMatches(
            {
              labelGroups: run.placement,
              image: run.placementImage,
              workingCopies: run.workingCopies,
              workingCopyStore: run.workingCopyStore,
            },
            by.offer,
          ),
          routedBy(by.sandbox),
          page.after ? claimedAfter(page.after) : undefined,
        ),
      )
      .orderBy(desc(run.priority), asc(run.createdAt), asc(run.id))
      .limit(page.max);

    return this.queuedRunsOf(rows.map(toRun));
  }

  private queuedRunsOf(waiting: readonly Run[]): Promise<QueuedRuns> {
    return withLeasedRequesters(this.context.db, waiting, (each) =>
      each.policy.exclusive ? each.requester : null,
    );
  }

  leasedAmong(
    requesters: readonly RunRequester[],
  ): Promise<readonly RunRequester[]> {
    return leasedRequestersAmong(this.context.db, requesters);
  }

  private selected() {
    return this.context.db.select({ run }).from(run);
  }

  async newestWithKey(
    workspaceId: WorkspaceId,
    key: WorkingCopyKey,
  ): Promise<Run | null> {
    const row = firstOf(
      await this.selected()
        .where(
          and(
            eq(run.workspaceId, workspaceId.value),
            eq(run.workingCopyKey, key.value),
          ),
        )
        .orderBy(desc(run.createdAt), desc(run.id))
        .limit(1),
    );

    return row ? toRun(row) : null;
  }

  async queuedWithKey(
    workspaceId: WorkspaceId,
    key: WorkingCopyKey,
  ): Promise<readonly Run[]> {
    const rows = await this.selected().where(
      and(
        eq(run.workspaceId, workspaceId.value),
        eq(run.state, 'queued'),
        eq(run.workingCopyKey, key.value),
      ),
    );

    return rows.map(toRun);
  }

  async queuedFollowingStores(
    workspaceId: WorkspaceId,
    onLine: LineId | null,
  ): Promise<readonly Run[]> {
    const rows = await this.selected().where(
      and(
        eq(run.workspaceId, workspaceId.value),
        eq(run.state, 'queued'),
        isNull(run.firstStartedAt),
        onLine
          ? and(eq(run.storeFollows, 'line'), eq(run.lineId, onLine.value))
          : isNotNull(run.storeFollows),
      ),
    );

    return rows.map(toRun);
  }

  async queuedOnHarnesses(
    workspaceId: WorkspaceId,
    harnesses: readonly HarnessId[],
  ): Promise<readonly Run[]> {
    if (harnesses.length === 0) {
      return [];
    }

    const rows = await this.selected().where(
      and(
        eq(run.workspaceId, workspaceId.value),
        eq(run.state, 'queued'),
        inArray(
          run.harness,
          harnesses.map((each) => each.value),
        ),
      ),
    );

    return rows.map(toRun);
  }

  async queuedFirstRuns(
    workspaceId: WorkspaceId,
    page: {
      readonly lines: readonly LineId[];
      readonly avoiding: readonly WorkingCopyKey[];
      readonly queuedSince: Date;
    },
  ): Promise<QueuedRuns> {
    const waiting: Run[] = [];

    for (const line of page.lines) {
      const rows = await this.selected()
        .where(
          and(
            eq(run.workspaceId, workspaceId.value),
            eq(run.state, 'queued'),
            gte(run.queuedAt, page.queuedSince),
            firstRunOf(line),
            avoidingKeys(page.avoiding),
          ),
        )
        .orderBy(desc(run.priority), asc(run.createdAt), asc(run.id))
        .limit(FIRST_RUNS_PER_LINE);

      waiting.push(...rows.map(toRun));
    }

    return this.queuedRunsOf(waiting);
  }

  async findById(id: RunId): Promise<Run | null> {
    const row = firstOf(
      await this.selected().where(eq(run.id, id.value)).limit(1),
    );

    return row ? toRun(row) : null;
  }

  async findLocked(id: RunId): Promise<Run | null> {
    if (!this.context.transacting) {
      throw new Error('A lock on a run needs a transaction');
    }

    await this.context.db
      .select({ id: run.id })
      .from(run)
      .where(eq(run.id, id.value))
      // Not a shared lock: fetches that overlap would hold off everybody who changes the run.
      .for('no key update');

    // A statement of its own, so that it sees what the transaction it waited for wrote.
    return this.findById(id);
  }

  async save(saved: Run): Promise<void> {
    if (!saved.hasEvents) {
      await this.stored(saved);
      return;
    }

    await this.context.inTransaction(async () => {
      await this.stored(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async stored(saved: Run): Promise<void> {
    const written = await this.context.db
      .update(run)
      .set({
        version: saved.version + 1,
        ...stageRowOf(saved.stage),
        attempt: saved.attempt.number,
        spec: RunSpecPersistence.toRow(saved.spec),
        usesSecrets: saved.usesSecrets,
        injectsSecrets: saved.injectsSecrets,
        ...workingCopiesOf(saved.placement),
        lineFingerprint: saved.lineFingerprint?.value ?? null,
        suspendedAttempts: saved.suspendedAttempts.map((each) => each.number),
        unfetchedAttempts: saved.unfetchedAttempts.map((each) => each.number),
        heldAttempts: saved.heldAttempts.map((each) => each.number),
        timedOutAttempts: saved.timedOutAttempts.map((each) => each.number),
        retryProbeAttempts: saved.retryProbeAttempts.map((each) => each.number),
        askedAPerson: saved.askedAPerson,
        queuedAt: saved.queuedAt,
        ...startOf(saved),
        ...provisioningOf(saved),
        ...ranOnOf(saved),
      })
      .where(and(eq(run.id, saved.id.value), eq(run.version, saved.version)))
      .returning({ id: run.id });

    if (written.length === 0) {
      throw new RunVersionConflictError(saved.id.value);
    }
  }

  async expiredLeases(now: Date): Promise<readonly RunPlace[]> {
    return this.placesWhere(
      and(
        inArray(run.state, [...LEASED_RUN_STATES]),
        lte(run.leaseExpiresAt, now),
      ),
    );
  }

  async reservedFor(runner: RunnerId): Promise<Run | null> {
    const found = firstOf(
      await this.selected()
        .where(and(eq(run.state, 'queued'), eq(run.reservedFor, runner.value)))
        .limit(1),
    );

    return found ? toRun(found) : null;
  }

  async withExpiredReservations(now: Date): Promise<readonly RunPlace[]> {
    return this.placesWhere(
      and(eq(run.state, 'queued'), lte(run.reservedUntil, now)),
    );
  }

  private async placesWhere(where: SQL | undefined): Promise<RunPlace[]> {
    const rows = await this.context.db
      .select({ id: run.id, workspaceId: run.workspaceId })
      .from(run)
      .where(where);

    return rows.map((row) => ({
      id: RunId.of(row.id),
      workspaceId: WorkspaceId.of(row.workspaceId),
    }));
  }

  async claimedBy(runner: RunnerId): Promise<readonly Run[]> {
    const rows = await this.selected().where(
      and(eq(run.state, 'claimed'), eq(run.claimedBy, runner.value)),
    );

    return rows.map(toRun);
  }
}

const orderedOf = (added: Run) => {
  const { requester, policy, workingCopy } = added;

  return {
    requesterOwner: requester.owner.value,
    requesterKind: requester.kind,
    requesterId: requester.id,
    requesterToken: requester.token,
    teamId: requester.team?.value ?? null,
    ...policy.parts,
    workingCopyKey: workingCopy?.key.value ?? null,
    workingCopyRejoinable: workingCopy?.rejoinable ?? null,
    workingCopyRestores: workingCopy?.restores ?? null,
    restoreArchiveId: added.restore?.value ?? null,
    extensions: added.extensions.value,
    tags: added.tags.value,
    lineId: added.line?.value ?? null,
    lineFingerprint: added.lineFingerprint?.value ?? null,
    storeFollows: added.ordered.storeFollows,
  };
};

const workingCopyFrom = (row: Row): RunWorkingCopy | null => {
  if (row.workingCopyKey === null) {
    return null;
  }

  if (row.workingCopyRejoinable === null || row.workingCopyRestores === null) {
    throw new InconsistentStateError(
      'run',
      `names a working copy without saying how it is used (${row.id})`,
    );
  }

  return RunWorkingCopy.of({
    key: WorkingCopyKey.parse(row.workingCopyKey),
    rejoinable: row.workingCopyRejoinable,
    restores: row.workingCopyRestores,
  });
};

const startOf = (saving: Run) => ({
  startedFromArchiveId: saving.startedFrom?.archive?.value ?? null,
  startedFromCheckouts: saving.startedFrom?.parts.checkouts ?? null,
  startedFromAttempt: saving.startedFrom?.attempt ?? null,
  startedFromAt: saving.startedFrom?.at ?? null,
  endHeads: saving.endHeads.map((each) => ({
    ...each.parts,
    ...(saving.endHeadsAttempt === null
      ? {}
      : { attempt: saving.endHeadsAttempt }),
  })),
  firstStartedAt: saving.spent.firstStartedAt,
  queuedMs: saving.spent.queuedMs,
  runningMs: saving.spent.runningMs,
});

// Where nothing says which attempt reported them, only a run on its first attempt leaves no doubt.
const endHeadsAttemptOf = (row: Row): number | null => {
  const reported = firstOf(row.endHeads);

  return reported ? (reported.attempt ?? (row.attempt === 1 ? 1 : null)) : null;
};

const startFrom = (row: Row): StartingPoint | null => {
  const { startedFromAttempt, startedFromAt, startedFromCheckouts } = row;

  if (
    startedFromAttempt === null &&
    startedFromAt === null &&
    startedFromCheckouts === null &&
    row.startedFromArchiveId === null
  ) {
    return null;
  }

  if (
    startedFromAttempt === null ||
    startedFromAt === null ||
    startedFromCheckouts === null
  ) {
    throw new InconsistentStateError(
      'run',
      `records only part of where it started (${row.id})`,
    );
  }

  return StartingPoint.rehydrate({
    archive: row.startedFromArchiveId,
    checkouts: startedFromCheckouts,
    attempt: startedFromAttempt,
    at: startedFromAt,
  });
};

const provisioningOf = (saving: Run) => ({
  provisionAttempts: saving.provisioning.attempts,
  nextProvisionAttemptAt: saving.provisioning.nextAttemptAt,
  requeueCount: saving.requeueCount.count,
  claimableFrom: saving.requeueCount.claimableFrom,
});

const ranOnOf = (saving: Run) => ({
  ranOnKind: saving.ranOn?.kind ?? null,
  ranOnKey: saving.ranOn?.key ?? null,
  ranOnPlatform: saving.ranOn?.platform ?? null,
});

const ranOnFrom = (row: Row): RunnerSource | null => {
  const { ranOnKind, ranOnKey, ranOnPlatform } = row;

  if (ranOnKind === null && ranOnKey === null && ranOnPlatform === null) {
    return null;
  }

  if (ranOnKind === null || ranOnKey === null || ranOnPlatform === null) {
    throw new InconsistentStateError(
      'run',
      `records only part of where it ran (${row.id})`,
    );
  }

  return RunnerSource.of({
    kind: ranOnKind,
    key: ranOnKey,
    platform: ranOnPlatform,
  });
};

export const toRun = ({ run: row }: Selected): Run =>
  Run.rehydrate({
    id: RunId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    harness: HarnessId.of(row.harness),
    priority: RunPriority.of(row.priority),
    requester: RunRequesterPersistence.fromRow(row),
    policy: RunPolicy.of({
      holdsTurn: row.holdsTurn,
      gated: row.gated,
      actsBeyondItself: row.actsBeyondItself,
      asks: row.asks,
      listed: row.listed,
      exclusive: row.exclusive,
      waitsOutHolds: row.waitsOutHolds,
    }),
    workingCopy: workingCopyFrom(row),
    restore: nonEmpty(row.restoreArchiveId)
      ? WorkingCopyArchiveId.of(row.restoreArchiveId)
      : null,
    extensions: storedAs(row.id, () => RunExtensions.of(row.extensions)),
    tags: storedAs(row.id, () => RunTags.of(row.tags)),
    line: row.lineId === null ? null : LineId.of(row.lineId),
    lineFingerprint:
      row.lineFingerprint === null
        ? null
        : WarmFingerprint.of(row.lineFingerprint),
    storeFollows: row.storeFollows,
    spec: RunSpecPersistence.fromRow(row.spec),
    placement: placementFrom(row),
    stage: stageFrom(row),
    provisioning: Provisioning.rehydrate(
      row.provisionAttempts,
      row.nextProvisionAttemptAt,
    ),
    attempt: row.attempt,
    requeueCount: RequeueCount.rehydrate(row.requeueCount, row.claimableFrom),
    suspendedAttempts: row.suspendedAttempts,
    unfetchedAttempts: row.unfetchedAttempts,
    heldAttempts: row.heldAttempts,
    timedOutAttempts: row.timedOutAttempts,
    retryProbeAttempts: row.retryProbeAttempts,
    startedFrom: startFrom(row),
    askedAPerson: row.askedAPerson,
    version: row.version,
    orderFingerprint: row.orderFingerprint,
    queuedAt: row.queuedAt,
    createdAt: row.createdAt,
    endHeads: row.endHeads.map((each) => CheckoutHead.rehydrate(each)),
    endHeadsAttempt: endHeadsAttemptOf(row),
    spent: TimeSpent.rehydrate({
      queuedMs: row.queuedMs,
      runningMs: row.runningMs,
      firstStartedAt: row.firstStartedAt,
    }),
    ranOn: ranOnFrom(row),
  });
