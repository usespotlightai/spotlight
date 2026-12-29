import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { memoryRevision } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, gt, isNull, lte, or, type SQL } from 'drizzle-orm';

export type RevisionRow = typeof memoryRevision.$inferSelect;

export const standingAsOf = (asOf: Date | null): SQL | undefined =>
  asOf
    ? and(
        lte(memoryRevision.stoodFrom, asOf),
        or(
          isNull(memoryRevision.stoodUntil),
          gt(memoryRevision.stoodUntil, asOf),
        ),
      )
    : isNull(memoryRevision.stoodUntil);

export const standingMemoryOf = (row: RevisionRow): StandingMemory =>
  StandingMemory.of({
    revisionId: MemoryRevisionId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    setId: MemorySetId.of(row.setId),
    key: MemoryKey.of({
      line: row.lineKey,
      station: row.stationKey,
      name: MemoryName.of(row.name),
    }),
    scope: MemoryScope.of({
      teamId: TeamId.of(row.teamId),
      lineId: nonEmpty(row.lineId) ? LineId.of(row.lineId) : null,
      stationId: nonEmpty(row.stationId) ? StationId.of(row.stationId) : null,
      repository: nonEmpty(row.repository)
        ? Repository.of(row.repository)
        : null,
      paths: row.paths.flatMap((each) => MemoryPath.parsed(each) ?? []),
    }),
    body: MemoryBody.of(row.body),
    content: row.content,
    digest: row.digest,
    stoodFrom: row.stoodFrom,
    stoodUntil: row.stoodUntil,
  });
