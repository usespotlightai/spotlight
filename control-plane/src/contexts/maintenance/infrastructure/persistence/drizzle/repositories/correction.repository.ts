import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import {
  type CorrectionClassification,
  NOT_A_PATTERN,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import type {
  CorrectionWithoutRun,
  CorrectionsWithoutRunOf,
} from '@maintenance/domain/value-objects/correction-without-run';
import { PATTERN_CONCERNS } from '@maintenance/domain/value-objects/pattern-concern';
import { CORRECTION_PATTERN_TYPES } from '@maintenance/domain/value-objects/pattern-type';
import {
  correction,
  correctionWithoutRun,
  unattributedCorrection,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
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
  countDistinct,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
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
    // As Correction.faultsItsRun: a message counts once it names a pattern.
    or(ne(correction.source, 'message'), eq(correction.verdict, 'pattern')),
  );

@Injectable()
export class DrizzleCorrectionRepository implements CorrectionRepository {
  constructor(private readonly context: DrizzleContext) {}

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
      .orderBy(correction.at);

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

  async correctedRunsAtStation(
    stationId: string,
    from: Date,
    to: Date,
  ): Promise<number> {
    const rows = await this.context.db
      .select({ runs: countDistinct(correction.runId) })
      .from(correction)
      .where(faultingAtStation(stationId, from, to));

    return firstOf(rows)?.runs ?? 0;
  }

  async runsCorrectedAmong(runIds: readonly RunId[]): Promise<RunId[]> {
    if (runIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .selectDistinct({ runId: correction.runId })
      .from(correction)
      .where(
        and(
          inArray(
            correction.runId,
            runIds.map((each) => each.value),
          ),
          or(
            ne(correction.source, 'message'),
            isNull(correction.verdict),
            eq(correction.verdict, 'pattern'),
          ),
        ),
      );

    return rows.map((row) => RunId.of(row.runId));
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
  }

  async unattributed(
    limit: number,
    after: Pick<Correction, 'at' | 'id'> | null,
  ): Promise<Correction[]> {
    const rows = await this.context.db
      .select()
      .from(correction)
      .innerJoin(
        unattributedCorrection,
        eq(unattributedCorrection.correctionId, correction.id),
      )
      .where(
        after
          ? or(
              gt(correction.at, after.at),
              and(
                eq(correction.at, after.at),
                gt(correction.id, after.id.value),
              ),
            )
          : undefined,
      )
      .orderBy(asc(correction.at), asc(correction.id))
      .limit(limit);

    return rows.map((row) => toCorrection(row.correction));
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

  async addWithoutRun(said: CorrectionWithoutRun): Promise<void> {
    await this.context.db
      .insert(correctionWithoutRun)
      .values({
        workspaceId: said.workspaceId.value,
        teamId: said.teamId.value,
        lineId: said.lineId.value,
        taskId: said.taskId.value,
        source: said.source,
        key: said.key,
        reviewedHead: said.reviewedHead,
        reason: said.reason,
        at: said.at,
      })
      .onConflictDoNothing();
  }

  async countWithoutRunOnLine(
    lineId: LineId,
    from: Date,
    to: Date,
  ): Promise<number> {
    const rows = await this.context.db
      .select({ corrections: count() })
      .from(correctionWithoutRun)
      .where(
        and(
          eq(correctionWithoutRun.lineId, lineId.value),
          gte(correctionWithoutRun.at, from),
          lt(correctionWithoutRun.at, to),
        ),
      );

    return firstOf(rows)?.corrections ?? 0;
  }

  async removeWithoutRun(of: CorrectionsWithoutRunOf): Promise<void> {
    await this.context.db
      .delete(correctionWithoutRun)
      .where(
        'lineId' in of
          ? eq(correctionWithoutRun.lineId, of.lineId.value)
          : 'teamId' in of
            ? eq(correctionWithoutRun.teamId, of.teamId.value)
            : 'workspaceId' in of
              ? eq(correctionWithoutRun.workspaceId, of.workspaceId.value)
              : and(
                  eq(correctionWithoutRun.taskId, of.taskId.value),
                  of.key === undefined
                    ? undefined
                    : eq(correctionWithoutRun.key, of.key),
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
