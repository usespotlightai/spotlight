import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  ArchiveCursor,
  ArchiveDue,
  ArchiveReferencesPort,
  ArchivesDue,
} from '@runs/application/ports/archive-references.port';
import type { ArchiveRemovalCutoffs } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { goneArchiveHolder } from '@runs/infrastructure/persistence/drizzle/schemas/gone-archive-holder.schema';
import { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { startingPointHoldRun } from '@runs/infrastructure/persistence/drizzle/schemas/starting-point-hold.schema';
import { workingCopyArchive } from '@runs/infrastructure/persistence/drizzle/schemas/working-copy-archive.schema';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import {
  and,
  asc,
  eq,
  exists,
  gt,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  min,
  not,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

const newer = alias(workingCopyArchive, 'newer');
const older = alias(workingCopyArchive, 'older');

const startedFromIt = eq(run.startedFromArchiveId, workingCopyArchive.id);

const holdsTheRun = and(
  eq(startingPointHoldRun.workspaceId, run.workspaceId),
  eq(startingPointHoldRun.runId, run.id),
);

const newerOfTheSame = and(
  eq(newer.workspaceId, workingCopyArchive.workspaceId),
  eq(newer.workingCopyKey, workingCopyArchive.workingCopyKey),
  gt(newer.completedAt, workingCopyArchive.completedAt),
);

const olderOfTheSame = and(
  eq(older.workspaceId, workingCopyArchive.workspaceId),
  eq(older.workingCopyKey, workingCopyArchive.workingCopyKey),
  lt(older.completedAt, workingCopyArchive.completedAt),
);

const goneHolderOfIt = and(
  eq(goneArchiveHolder.workspaceId, workingCopyArchive.workspaceId),
  eq(goneArchiveHolder.workingCopyKey, workingCopyArchive.workingCopyKey),
);

const dueOf = (row: {
  readonly id: string;
  readonly workingCopyKey: string;
  readonly grantedAt: Date;
  readonly supersededAt: Date | null;
  readonly olderStored: boolean;
  readonly lastStartedFromAt: Date | null;
  readonly pinned: boolean;
}): ArchiveDue => ({
  id: WorkingCopyArchiveId.of(row.id),
  workingCopyKey: WorkingCopyKey.parse(row.workingCopyKey),
  grantedAt: row.grantedAt,
  supersededAt: row.supersededAt,
  olderStored: row.olderStored,
  lastStartedFromAt: row.lastStartedFromAt,
  pinned: row.pinned,
});

const pastCursor = (after: ArchiveCursor | null) =>
  after
    ? or(
        gt(workingCopyArchive.grantedAt, after.grantedAt),
        and(
          eq(workingCopyArchive.grantedAt, after.grantedAt),
          gt(workingCopyArchive.id, after.id.value),
        ),
      )
    : undefined;

@Injectable()
export class DrizzleArchiveReferences implements ArchiveReferencesPort {
  constructor(private readonly context: DrizzleContext) {}

  private get db() {
    return this.context.db;
  }

  async of(id: WorkingCopyArchiveId): Promise<ArchiveDue | null> {
    const row = firstOf(
      await this.selected().where(eq(workingCopyArchive.id, id.value)).limit(1),
    );

    return row ? dueOf(row) : null;
  }

  // Only archives that WorkingCopyArchive.removableAt may let go now, so a pass never pages the whole table. It is a
  // superset: the aggregate still decides each one, with the holder's release time, which only its owner knows.
  async due(
    cutoffs: ArchiveRemovalCutoffs,
    after: ArchiveCursor | null,
    limit: number,
  ): Promise<ArchivesDue> {
    const rows = await this.selected()
      .where(and(pastCursor(after), this.mayBeRemovable(cutoffs)))
      .orderBy(asc(workingCopyArchive.grantedAt), asc(workingCopyArchive.id))
      .limit(limit);

    const due = rows.map(dueOf);
    const last = itemAt(due, due.length - 1);

    return {
      due,
      next:
        due.length === limit && last
          ? { grantedAt: last.grantedAt, id: last.id }
          : null,
    };
  }

  private selected() {
    return this.db
      .select({
        id: workingCopyArchive.id,
        workingCopyKey: workingCopyArchive.workingCopyKey,
        grantedAt: workingCopyArchive.grantedAt,
        supersededAt: this.supersededAt().mapWith(
          workingCopyArchive.completedAt,
        ),
        olderStored: exists(this.olderStored()).mapWith(Boolean),
        lastStartedFromAt: this.lastStartedFromAt().mapWith(run.startedFromAt),
        pinned: exists(this.pinning()).mapWith(Boolean),
      })
      .from(workingCopyArchive);
  }

  // The rules of WorkingCopyArchive.removableAt, each by the cutoff named after its wait.
  private mayBeRemovable({
    grantedIncompleteBy,
    supersededBy,
    releasedBy,
    startedFromBy,
  }: ArchiveRemovalCutoffs): SQL | undefined {
    // INCOMPLETE_ARCHIVE_WAIT_MS
    const incompleteWaitOver = and(
      isNull(workingCopyArchive.completedAt),
      lte(workingCopyArchive.grantedAt, grantedIncompleteBy),
    );
    // RETENTION_AFTER_STARTED_FROM_MS
    const startedFromRetentionOver = sql`coalesce(${this.lastStartedFromAt()} <= ${startedFromBy}, true)`;
    // RETENTION_AFTER_SUPERSEDED_MS
    const supersededRetentionOver = sql`coalesce(${this.supersededAt()} <= ${supersededBy}, false)`;
    // RETENTION_AFTER_RELEASE_MS counts from the later of completion and the holder's release, which only the owner of
    // the working copy knows, so it cannot be over before it is over since completion. It lets nothing go while an
    // older archive of the same working copy is stored.
    const releaseRetentionMayBeOver = and(
      lte(workingCopyArchive.completedAt, releasedBy),
      not(exists(this.olderStored())),
    );

    return or(
      incompleteWaitOver,
      and(
        isNotNull(workingCopyArchive.completedAt),
        or(
          // An archive with no holder goes at once, before its pins count.
          exists(this.holderGone()),
          and(
            not(exists(this.pinning())),
            startedFromRetentionOver,
            or(supersededRetentionOver, releaseRetentionMayBeOver),
          ),
        ),
      ),
    );
  }

  private supersededAt() {
    return sql<Date | null>`(${this.db
      .select({ at: min(newer.completedAt) })
      .from(newer)
      .where(newerOfTheSame)})`;
  }

  private olderStored() {
    return this.db
      .select({ one: sql`1` })
      .from(older)
      .where(olderOfTheSame);
  }

  private lastStartedFromAt() {
    return sql<Date | null>`(${this.db
      .select({ at: max(run.startedFromAt) })
      .from(run)
      .where(startedFromIt)})`;
  }

  private holderGone() {
    return this.db
      .select({ one: sql`1` })
      .from(goneArchiveHolder)
      .where(goneHolderOfIt);
  }

  private pinning() {
    return this.db
      .select({ one: sql`1` })
      .from(run)
      .innerJoin(startingPointHoldRun, holdsTheRun)
      .where(startedFromIt);
  }
}
