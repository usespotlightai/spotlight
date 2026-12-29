import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { Memory } from '@memory/domain/entities/memory.entity';
import { MemorySetAlreadyExistsError } from '@memory/domain/exceptions/memory-set-already-exists.error';
import { MemorySetVersionConflictError } from '@memory/domain/exceptions/memory-set-version-conflict.error';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import {
  MemorySetPlace,
  type PlaceKeys,
} from '@memory/domain/value-objects/memory-set-place.vo';
import {
  MemorySetSource,
  type SentFolder,
} from '@memory/domain/value-objects/memory-set-source.vo';
import {
  memoryRevision,
  memorySet,
} from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
} from '@platform/persistence/drizzle/violations';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';

type SetRow = typeof memorySet.$inferSelect;

type RevisionRow = typeof memoryRevision.$inferSelect;

const memoryOf = (row: RevisionRow): Memory =>
  Memory.rehydrate({
    revisionId: MemoryRevisionId.of(row.id),
    name: MemoryName.of(row.name),
    file: MemoryFile.of({
      content: row.content,
      digest: row.digest,
      body: MemoryBody.of(row.body),
      repository: nonEmpty(row.repository)
        ? Repository.of(row.repository)
        : null,
      paths: row.paths.flatMap((each) => MemoryPath.parsed(each) ?? []),
    }),
    stoodFrom: row.stoodFrom,
  });

const rehydrated = (
  row: SetRow,
  revisions: readonly RevisionRow[],
): MemorySet =>
  MemorySet.rehydrate({
    id: MemorySetId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    place: MemorySetPlace.rehydrate({
      line: row.lineKey,
      station: row.stationKey,
      lineId: nonEmpty(row.lineId) ? LineId.of(row.lineId) : null,
      stationId: nonEmpty(row.stationId) ? StationId.of(row.stationId) : null,
    }),
    source:
      nonEmpty(row.sourceRepository) && nonEmpty(row.sourcePath)
        ? MemorySetSource.of({
            repository: row.sourceRepository,
            path: row.sourcePath,
          })
        : null,
    writable: row.writable,
    memories: [...revisions]
      .sort((one, other) => one.name.localeCompare(other.name))
      .map(memoryOf),
    appliedAt: row.appliedAt,
    version: row.version,
  });

const setColumns = (set: MemorySet) => ({
  lineKey: set.place.line,
  stationKey: set.place.station,
  lineId: set.place.lineId?.value ?? null,
  stationId: set.place.stationId?.value ?? null,
  sourceRepository: set.source?.repository.value ?? null,
  sourcePath: set.source?.path ?? null,
  writable: set.writable,
  appliedAt: set.appliedAt,
});

const revisionRowOf = (
  set: MemorySet,
  memory: Memory,
): typeof memoryRevision.$inferInsert => ({
  id: memory.revisionId.value,
  workspaceId: set.workspaceId.value,
  teamId: set.teamId.value,
  setId: set.id.value,
  lineKey: set.place.line,
  stationKey: set.place.station,
  lineId: set.place.lineId?.value ?? null,
  stationId: set.place.stationId?.value ?? null,
  name: memory.name.value,
  digest: memory.file.digest,
  content: memory.file.content,
  body: memory.file.body.value,
  repository: memory.file.repository?.value ?? null,
  paths: memory.file.paths.map((each) => each.value),
  stoodFrom: memory.stoodFrom,
  stoodUntil: null,
});

const placedAt = (keys: PlaceKeys): SQL | undefined =>
  and(
    keys.line === null
      ? isNull(memorySet.lineKey)
      : eq(memorySet.lineKey, keys.line),
    keys.station === null
      ? isNull(memorySet.stationKey)
      : eq(memorySet.stationKey, keys.station),
  );

@Injectable()
export class DrizzleMemorySets implements MemorySetRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  withId(id: MemorySetId): Promise<MemorySet | null> {
    return this.first(eq(memorySet.id, id.value));
  }

  async withIds(ids: readonly MemorySetId[]): Promise<readonly MemorySet[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.withMemories(
      await this.context.db
        .select()
        .from(memorySet)
        .where(
          inArray(
            memorySet.id,
            ids.map((each) => each.value),
          ),
        ),
    );
  }

  at(teamId: TeamId, keys: PlaceKeys): Promise<MemorySet | null> {
    return this.first(and(eq(memorySet.teamId, teamId.value), placedAt(keys)));
  }

  async ofTeam(teamId: TeamId): Promise<readonly MemorySet[]> {
    const rows = await this.context.db
      .select()
      .from(memorySet)
      .where(eq(memorySet.teamId, teamId.value))
      .orderBy(asc(memorySet.lineKey), asc(memorySet.stationKey));

    return this.withMemories(rows);
  }

  async sending(folder: SentFolder): Promise<readonly MemorySet[]> {
    return this.withMemories(
      await this.context.db
        .select()
        .from(memorySet)
        .where(
          and(
            eq(memorySet.workspaceId, folder.workspaceId.value),
            sql`lower(${memorySet.sourceRepository}) = lower(${folder.source.repository.value})`,
            eq(memorySet.sourcePath, folder.source.path),
          ),
        ),
    );
  }

  async save(set: MemorySet): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(set);
      await this.events.dispatch(set.pullEvents());
    });
  }

  private async stored(set: MemorySet): Promise<void> {
    if (set.isNew) {
      try {
        await this.context.db.insert(memorySet).values({
          id: set.id.value,
          workspaceId: set.workspaceId.value,
          teamId: set.teamId.value,
          ...setColumns(set),
          version: 1,
        });
      } catch (error) {
        if (codeOf(error) === UNIQUE_VIOLATION) {
          throw new MemorySetAlreadyExistsError(set.place.folder || 'the team');
        }

        throw error;
      }

      await this.revisionsBroughtIn(set);
      return;
    }

    const inPlace = and(
      eq(memorySet.id, set.id.value),
      eq(memorySet.version, set.version),
    );
    const touched = set.isDeleted
      ? await this.context.db
          .delete(memorySet)
          .where(inPlace)
          .returning({ id: memorySet.id })
      : await this.context.db
          .update(memorySet)
          .set({ ...setColumns(set), version: set.version + 1 })
          .where(inPlace)
          .returning({ id: memorySet.id });

    if (touched.length === 0) {
      throw new MemorySetVersionConflictError(set.id.value);
    }

    const kept = set.memories.map((each) => each.revisionId.value);

    await this.context.db
      .update(memoryRevision)
      .set({ stoodUntil: set.appliedAt })
      .where(
        and(
          eq(memoryRevision.setId, set.id.value),
          isNull(memoryRevision.stoodUntil),
          kept.length > 0 ? notInArray(memoryRevision.id, kept) : undefined,
        ),
      );
    await this.revisionsBroughtIn(set);
  }

  private async revisionsBroughtIn(set: MemorySet): Promise<void> {
    const rows = set.memories.map((each) => revisionRowOf(set, each));

    if (rows.length > 0) {
      await this.context.db
        .insert(memoryRevision)
        .values(rows)
        .onConflictDoNothing({ target: memoryRevision.id });
    }
  }

  private async first(where: SQL | undefined): Promise<MemorySet | null> {
    const row = firstOf(
      await this.context.db.select().from(memorySet).where(where).limit(1),
    );

    return row ? (firstOf(await this.withMemories([row])) ?? null) : null;
  }

  private async withMemories(
    rows: readonly SetRow[],
  ): Promise<readonly MemorySet[]> {
    if (rows.length === 0) {
      return [];
    }

    const revisions = await this.context.db
      .select()
      .from(memoryRevision)
      .where(
        and(
          inArray(
            memoryRevision.setId,
            rows.map((each) => each.id),
          ),
          isNull(memoryRevision.stoodUntil),
        ),
      );

    return rows.map((row) =>
      rehydrated(
        row,
        revisions.filter((each) => each.setId === row.id),
      ),
    );
  }
}
