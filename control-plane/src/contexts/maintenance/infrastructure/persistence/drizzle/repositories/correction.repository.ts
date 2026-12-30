import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import type {
  QueuedCorrection,
  CorrectionRepository,
  RestingCauses,
  UnreadCause,
} from '@maintenance/domain/repositories/correction.repository';
import type {
  ReviewPlace,
  ReviewsToRereadRepository,
} from '@maintenance/domain/repositories/reviews-to-reread.repository';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import {
  type CorrectionClassification,
  NOT_A_PATTERN,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { WORDS_ALONE } from '@maintenance/domain/value-objects/correction-source';
import { PATTERN_CONCERNS } from '@maintenance/domain/value-objects/pattern-concern';
import { CORRECTION_PATTERN_TYPES } from '@maintenance/domain/value-objects/pattern-type';
import {
  correction,
  causeUnreadCorrection,
  reviewToReread,
  unattributedCorrection,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { notInList } from '@platform/persistence/drizzle/in-list';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  notInArray,
} from 'drizzle-orm';

type Row = typeof correction.$inferSelect;

const classificationOf = (row: Row): CorrectionClassification | null => {
  if (row.verdict === null) {
    return null;
  }

  if (row.verdict === 'none') {
    return NOT_A_PATTERN;
  }

  const named = row.patterns ?? [];
  const patterns = named.flatMap((each) => {
    const type = CORRECTION_PATTERN_TYPES.find((known) => known === each.type);

    const concerns =
      PATTERN_CONCERNS.find((known) => known === each.concerns) ?? 'change';

    return nonEmpty(each.key) && nonEmpty(each.summary) && type
      ? [{ key: each.key, summary: each.summary, type, concerns }]
      : [];
  });

  if (patterns.length === 0 || patterns.length !== named.length) {
    throw new InconsistentStateError(
      'correction',
      'is classified into a pattern it does not name',
    );
  }

  return { verdict: 'pattern', patterns };
};

const QUEUED = {
  id: correction.id,
  at: correction.at,
  workspaceId: correction.workspaceId,
  teamId: correction.teamId,
  lineId: correction.lineId,
  taskId: correction.taskId,
  source: correction.source,
};

const queuedOf = (row: Pick<Row, keyof typeof QUEUED>): QueuedCorrection => ({
  id: CorrectionId.of(row.id),
  at: row.at,
  workspaceId: WorkspaceId.of(row.workspaceId),
  teamId: TeamId.of(row.teamId),
  lineId: LineId.of(row.lineId),
  taskId: TaskId.of(row.taskId),
  source: row.source,
});

const toCorrection = (row: Row): Correction =>
  Correction.rehydrate({
    id: CorrectionId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    lineId: LineId.of(row.lineId),
    stationId: StationId.of(row.stationId),
    taskId: TaskId.of(row.taskId),
    runId: RunId.of(row.runId),
    source: row.source,
    key: row.key,
    text: row.text,
    reverted: nonEmpty(row.revertedPullRequest)
      ? PullRequestUrl.of(row.revertedPullRequest)
      : null,
    place: nonEmpty(row.repository)
      ? CorrectionPlace.of({
          repository: Repository.of(row.repository),
          path: row.path,
          lines:
            row.lineStart !== null && row.lineEnd !== null
              ? { start: row.lineStart, end: row.lineEnd }
              : null,
        })
      : null,
    pair:
      nonEmpty(row.pairRepository) &&
      nonEmpty(row.before) &&
      nonEmpty(row.after)
        ? CorrectionPair.of({
            repository: Repository.of(row.pairRepository),
            before: row.before,
            after: row.after,
          })
        : null,
    reviewedHead: row.reviewedHead,
    notePosition: row.notePosition,
    author: nonEmpty(row.authorId) ? UserId.of(row.authorId) : null,
    at: row.at,
    classification: classificationOf(row),
    outside: row.outsideCause,
    retraction:
      row.retractedAt === null
        ? null
        : {
            by: nonEmpty(row.retractedBy) ? UserId.of(row.retractedBy) : null,
            at: row.retractedAt,
          },
    restoration:
      row.restoredAt !== null && nonEmpty(row.restoredBy)
        ? { by: UserId.of(row.restoredBy), at: row.restoredAt }
        : null,
    version: row.version,
  });

const columnsOf = (each: Correction) => {
  const classification = each.classification;

  return {
    workspaceId: each.workspaceId.value,
    teamId: each.teamId.value,
    lineId: each.lineId.value,
    stationId: each.stationId.value,
    taskId: each.taskId.value,
    runId: each.runId.value,
    source: each.source,
    key: each.key,
    text: each.text,
    revertedPullRequest: each.reverted?.value ?? null,
    repository: each.place?.repository.value ?? null,
    path: each.place?.path ?? null,
    lineStart: each.place?.lines?.start ?? null,
    lineEnd: each.place?.lines?.end ?? null,
    pairRepository: each.pair?.repository.value ?? null,
    before: each.pair?.before ?? null,
    after: each.pair?.after ?? null,
    reviewedHead: each.reviewedHead,
    notePosition: each.notePosition,
    authorId: each.author?.value ?? null,
    at: each.at,
    outsideCause: each.outside,
    retractedBy: each.retraction?.by?.value ?? null,
    retractedAt: each.retraction?.at ?? null,
    restoredBy: each.restoration?.by.value ?? null,
    restoredAt: each.restoration?.at ?? null,
    verdict: classification?.verdict ?? null,
    patterns:
      classification?.verdict === 'pattern'
        ? classification.patterns.map((each) => ({ ...each }))
        : null,
  };
};

const faultingAtStation = (stationId: string, from: Date, to: Date) =>
  and(
    eq(correction.stationId, stationId),
    gte(correction.at, from),
    lt(correction.at, to),
    // As Correction.faultsItsRun: words alone (a message, a review comment, an agent's review), or one caused outside the station, once it names a pattern.
    or(
      and(
        notInArray(correction.source, [...WORDS_ALONE]),
        isNull(correction.outsideCause),
      ),
      eq(correction.verdict, 'pattern'),
    ),
  );

@Injectable()
export class DrizzleCorrectionRepository implements CorrectionRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async ofTask(taskId: TaskId): Promise<Correction[]> {
    const rows = await this.context.db
      .select()
      .from(correction)
      .where(eq(correction.taskId, taskId.value))
      .orderBy(correction.at);

    return rows.map(toCorrection);
  }

  async ofTasks(taskIds: readonly TaskId[]): Promise<Correction[]> {
    if (taskIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(correction)
      .where(
        inArray(
          correction.taskId,
          taskIds.map((each) => each.value),
        ),
      )
      .orderBy(correction.at);

    return rows.map(toCorrection);
  }

  async awaitingAgentPush(taskId: TaskId): Promise<Correction[]> {
    const rows = await this.context.db
      .select()
      .from(correction)
      .where(
        and(
          eq(correction.taskId, taskId.value),
          isNotNull(correction.reviewedHead),
        ),
      )
      .orderBy(correction.at);

    return rows.map(toCorrection);
  }

  async withKey(taskId: TaskId, key: string): Promise<Correction | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(correction)
        .where(
          and(eq(correction.taskId, taskId.value), eq(correction.key, key)),
        ),
    );

    return row ? toCorrection(row) : null;
  }

  async withKeyIn(
    workspaceId: WorkspaceId,
    key: string,
  ): Promise<Correction[]> {
    const rows = await this.context.db
      .select()
      .from(correction)
      .where(
        and(
          eq(correction.workspaceId, workspaceId.value),
          eq(correction.key, key),
        ),
      );

    return rows.map(toCorrection);
  }

  async find(ids: readonly CorrectionId[]): Promise<Correction[]> {
    if (ids.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(correction)
      .where(
        inArray(
          correction.id,
          ids.map((each) => each.value),
        ),
      )
      .orderBy(asc(correction.at), asc(correction.id));

    return rows.map(toCorrection);
  }

  async countAtStation(
    stationId: string,
    from: Date,
    to: Date,
  ): Promise<number> {
    const rows = await this.context.db
      .select({ corrections: count() })
      .from(correction)
      .where(faultingAtStation(stationId, from, to));

    return firstOf(rows)?.corrections ?? 0;
  }

  async ofRuns(runIds: readonly RunId[]): Promise<Correction[]> {
    if (runIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(correction)
      .where(
        inArray(
          correction.runId,
          runIds.map((each) => each.value),
        ),
      );

    return rows.map(toCorrection);
  }

  async ofLine(lineId: LineId): Promise<Correction[]> {
    const rows = await this.context.db
      .select()
      .from(correction)
      .where(eq(correction.lineId, lineId.value));

    return rows.map(toCorrection);
  }

  async ofTeam(teamId: TeamId): Promise<Correction[]> {
    const rows = await this.context.db
      .select()
      .from(correction)
      .where(eq(correction.teamId, teamId.value));

    return rows.map(toCorrection);
  }

  async ofWorkspace(workspaceId: WorkspaceId): Promise<Correction[]> {
    const rows = await this.context.db
      .select()
      .from(correction)
      .where(eq(correction.workspaceId, workspaceId.value));

    return rows.map(toCorrection);
  }

  async add(added: Correction): Promise<void> {
    const written = await this.context.db
      .insert(correction)
      .values({
        id: added.id.value,
        ...columnsOf(added),
        version: added.version,
      })
      .onConflictDoNothing()
      .returning({ id: correction.id });

    if (written.length === 0) {
      throw new CorrectionVersionConflictError();
    }

    await this.events.dispatch(added.pullEvents());
  }

  async save(saved: Correction): Promise<void> {
    const written = await this.context.db
      .update(correction)
      .set({ ...columnsOf(saved), version: saved.version + 1 })
      .where(
        and(
          eq(correction.id, saved.id.value),
          eq(correction.version, saved.version),
        ),
      )
      .returning({ id: correction.id });

    if (written.length === 0) {
      throw new CorrectionVersionConflictError();
    }

    await this.events.dispatch(saved.pullEvents());
  }

  async unattributed(
    limit: number,
    after: Pick<Correction, 'at' | 'id'> | null,
    exceptLines: readonly string[],
  ): Promise<QueuedCorrection[]> {
    const rows = await this.context.db
      .select(QUEUED)
      .from(correction)
      .innerJoin(
        unattributedCorrection,
        eq(unattributedCorrection.correctionId, correction.id),
      )
      .where(
        and(
          notInList(correction.lineId, exceptLines),
          after
            ? or(
                gt(correction.at, after.at),
                and(
                  eq(correction.at, after.at),
                  gt(correction.id, after.id.value),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(asc(correction.at), asc(correction.id))
      .limit(limit);

    return rows.map(queuedOf);
  }

  async attributed(ids: readonly CorrectionId[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    await this.context.db.delete(unattributedCorrection).where(
      inArray(
        unattributedCorrection.correctionId,
        ids.map((each) => each.value),
      ),
    );
  }

  async attributeAgain(ids: readonly CorrectionId[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    await this.context.db
      .insert(unattributedCorrection)
      .values(ids.map((each) => ({ correctionId: each.value })))
      .onConflictDoNothing();
  }

  async causeUnread(
    limit: number,
    after: Pick<Correction, 'at' | 'id'> | null,
    now: Date,
    resting: RestingCauses,
  ): Promise<UnreadCause[]> {
    const rows = await this.context.db
      .select({
        ...QUEUED,
        found: causeUnreadCorrection.found,
        unknownReads: causeUnreadCorrection.unknownReads,
      })
      .from(correction)
      .innerJoin(
        causeUnreadCorrection,
        eq(causeUnreadCorrection.correctionId, correction.id),
      )
      .where(
        and(
          isNull(causeUnreadCorrection.unknownSince),
          or(
            isNull(causeUnreadCorrection.dueAt),
            lte(causeUnreadCorrection.dueAt, now),
          ),
          notInList(correction.id, resting.corrections),
          // Messages, and causes found before, are read without GitHub.
          or(
            notInList(correction.workspaceId, resting.workspaces),
            isNotNull(causeUnreadCorrection.found),
            eq(correction.source, 'message'),
          ),
          after
            ? or(
                gt(correction.at, after.at),
                and(
                  eq(correction.at, after.at),
                  gt(correction.id, after.id.value),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(asc(correction.at), asc(correction.id))
      .limit(limit);

    return rows.map((row) => ({
      correction: queuedOf(row),
      found: row.found,
      unknownReads: row.unknownReads,
    }));
  }

  async causeFound(id: CorrectionId, cause: OutsideCause): Promise<void> {
    await this.context.db
      .update(causeUnreadCorrection)
      .set({ found: cause })
      .where(eq(causeUnreadCorrection.correctionId, id.value));
  }

  async causeBeingRead(
    ids: readonly CorrectionId[],
  ): Promise<ReadonlySet<string>> {
    if (ids.length === 0) {
      return new Set();
    }

    const rows = await this.context.db
      .select({ id: causeUnreadCorrection.correctionId })
      .from(causeUnreadCorrection)
      .where(
        and(
          inArray(
            causeUnreadCorrection.correctionId,
            ids.map((each) => each.value),
          ),
          isNull(causeUnreadCorrection.dueAt),
          isNull(causeUnreadCorrection.unknownSince),
        ),
      );

    return new Set(rows.map((row) => row.id));
  }

  async causeUnknownOf(
    ids: readonly CorrectionId[],
  ): Promise<ReadonlySet<string>> {
    if (ids.length === 0) {
      return new Set();
    }

    const rows = await this.context.db
      .select({ id: causeUnreadCorrection.correctionId })
      .from(causeUnreadCorrection)
      .where(
        and(
          inArray(
            causeUnreadCorrection.correctionId,
            ids.map((each) => each.value),
          ),
          isNotNull(causeUnreadCorrection.unknownSince),
        ),
      );

    return new Set(rows.map((row) => row.id));
  }

  async causeUnknownUntil(
    id: CorrectionId,
    readsBefore: number,
    at: Date,
  ): Promise<void> {
    await this.context.db
      .update(causeUnreadCorrection)
      .set({
        dueAt: at,
        unknownReads: readsBefore + 1,
      })
      // A cause found meanwhile, as a retraction, is kept to be recorded.
      .where(
        and(
          eq(causeUnreadCorrection.correctionId, id.value),
          isNull(causeUnreadCorrection.found),
          eq(causeUnreadCorrection.unknownReads, readsBefore),
        ),
      );
  }

  async causeUnknown(
    id: CorrectionId,
    readsBefore: number,
    at: Date,
  ): Promise<void> {
    await this.context.db
      .update(causeUnreadCorrection)
      .set({
        dueAt: null,
        unknownReads: readsBefore + 1,
        unknownSince: at,
      })
      // A cause found meanwhile, as a retraction, is kept to be recorded.
      .where(
        and(
          eq(causeUnreadCorrection.correctionId, id.value),
          isNull(causeUnreadCorrection.found),
          eq(causeUnreadCorrection.unknownReads, readsBefore),
        ),
      );
  }

  async causeUnreadUntil(
    id: CorrectionId,
    found: OutsideCause | null,
    at: Date,
  ): Promise<void> {
    await this.context.db
      .update(causeUnreadCorrection)
      .set({ dueAt: at })
      .where(
        and(
          eq(causeUnreadCorrection.correctionId, id.value),
          found === null
            ? isNull(causeUnreadCorrection.found)
            : eq(causeUnreadCorrection.found, found),
        ),
      );
  }

  async readCauseLater(id: CorrectionId): Promise<void> {
    await this.context.db
      .insert(causeUnreadCorrection)
      .values({ correctionId: id.value })
      .onConflictDoNothing();
  }

  async causeKnown(id: CorrectionId, cause: OutsideCause): Promise<void> {
    await this.context.db
      .insert(causeUnreadCorrection)
      .values({ correctionId: id.value, found: cause })
      .onConflictDoUpdate({
        target: causeUnreadCorrection.correctionId,
        set: { found: cause, dueAt: null, unknownReads: 0, unknownSince: null },
      });
  }

  async causeNotFound(id: CorrectionId): Promise<void> {
    await this.context.db
      .delete(causeUnreadCorrection)
      // A cause found meanwhile, as a retraction, is kept to be recorded.
      .where(
        and(
          eq(causeUnreadCorrection.correctionId, id.value),
          isNull(causeUnreadCorrection.found),
        ),
      );
  }

  async causeRead(ids: readonly CorrectionId[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    await this.context.db.delete(causeUnreadCorrection).where(
      inArray(
        causeUnreadCorrection.correctionId,
        ids.map((each) => each.value),
      ),
    );
  }

  async remove(removed: Correction): Promise<void> {
    const gone = await this.context.db
      .delete(correction)
      .where(
        and(
          eq(correction.id, removed.id.value),
          eq(correction.version, removed.version),
        ),
      )
      .returning({ id: correction.id });

    if (gone.length === 0) {
      throw new CorrectionVersionConflictError();
    }
  }
}

@Injectable()
export class DrizzleReviewsToReread implements ReviewsToRereadRepository {
  constructor(private readonly context: DrizzleContext) {}

  async due(
    limit: number,
    now: Date,
    except: readonly string[],
  ): Promise<readonly ReviewPlace[]> {
    const rows = await this.context.db
      .select({ id: correction.id, workspaceId: correction.workspaceId })
      .from(correction)
      .innerJoin(reviewToReread, eq(reviewToReread.correctionId, correction.id))
      .where(
        and(
          or(isNull(reviewToReread.dueAt), lte(reviewToReread.dueAt, now)),
          notInList(correction.id, except),
        ),
      )
      .orderBy(asc(correction.at), asc(correction.id))
      .limit(limit);

    return rows.map((row) => ({
      id: CorrectionId.of(row.id),
      workspaceId: WorkspaceId.of(row.workspaceId),
    }));
  }

  async find(id: CorrectionId): Promise<Correction | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(correction)
        .innerJoin(
          reviewToReread,
          eq(reviewToReread.correctionId, correction.id),
        )
        .where(eq(correction.id, id.value))
        .limit(1),
    );

    return row ? toCorrection(row.correction) : null;
  }

  async heldUntil(id: CorrectionId, at: Date): Promise<void> {
    await this.context.db
      .update(reviewToReread)
      .set({ dueAt: at })
      .where(eq(reviewToReread.correctionId, id.value));
  }

  async reread(id: CorrectionId): Promise<void> {
    await this.context.db
      .delete(reviewToReread)
      .where(eq(reviewToReread.correctionId, id.value));
  }
}
