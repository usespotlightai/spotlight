import type {
  DescribedMemory,
  MemoryUseWindow,
  TeamMemoryStanding,
  TeamMemoryUse,
  TeamMemoryUsePort,
} from '@memory/application/ports/team-memory-use.port';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import {
  memoryProposal,
  memoryRetirement,
  memoryRevision,
} from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
} from 'drizzle-orm';

type RevisionRow = Pick<
  typeof memoryRevision.$inferSelect,
  'id' | 'lineKey' | 'stationKey' | 'name' | 'body' | 'setId' | 'stoodFrom'
>;

const keyOf = (row: RevisionRow): string =>
  MemoryKey.of({
    line: row.lineKey,
    station: row.stationKey,
    name: MemoryName.of(row.name),
  }).value;

const REVISION = {
  id: memoryRevision.id,
  lineKey: memoryRevision.lineKey,
  stationKey: memoryRevision.stationKey,
  name: memoryRevision.name,
  body: memoryRevision.body,
  setId: memoryRevision.setId,
  stoodFrom: memoryRevision.stoodFrom,
  stoodUntil: memoryRevision.stoodUntil,
};

@Injectable()
export class DrizzleTeamMemoryUse implements TeamMemoryUsePort {
  constructor(private readonly context: DrizzleContext) {}

  async described(
    workspaceId: string,
    revisions: readonly string[],
  ): Promise<readonly DescribedMemory[]> {
    if (revisions.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select(REVISION)
      .from(memoryRevision)
      .where(
        and(
          eq(memoryRevision.workspaceId, workspaceId),
          inArray(memoryRevision.id, [...revisions]),
        ),
      );

    return rows.map((row) => ({
      revisionId: row.id,
      key: keyOf(row),
      body: row.body,
    }));
  }

  async standing(
    workspaceId: string,
    teamId: string,
    revisions: readonly string[],
  ): Promise<readonly TeamMemoryStanding[]> {
    if (revisions.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select(REVISION)
      .from(memoryRevision)
      .where(
        and(
          eq(memoryRevision.workspaceId, workspaceId),
          eq(memoryRevision.teamId, teamId),
          inArray(memoryRevision.id, [...revisions]),
        ),
      );

    return rows.map((row) => ({
      revisionId: row.id,
      key: keyOf(row),
      body: row.body,
      standing: row.stoodUntil === null,
      standingSince: row.stoodFrom,
    }));
  }

  async between(window: MemoryUseWindow): Promise<TeamMemoryUse> {
    const standing = firstOf(
      await this.context.db
        .select({ memories: count() })
        .from(memoryRevision)
        .where(
          and(
            eq(memoryRevision.workspaceId, window.workspaceId),
            eq(memoryRevision.teamId, window.teamId),
            isNull(memoryRevision.stoodUntil),
          ),
        ),
    );
    const retired = await this.context.db
      .select({
        ...REVISION,
        reason: memoryRetirement.reason,
        at: memoryRetirement.settledAt,
      })
      .from(memoryRetirement)
      .innerJoin(
        memoryRevision,
        eq(memoryRevision.id, memoryRetirement.revisionId),
      )
      .where(
        and(
          eq(memoryRetirement.workspaceId, window.workspaceId),
          eq(memoryRetirement.teamId, window.teamId),
          eq(memoryRetirement.state, 'merged'),
          gte(memoryRetirement.settledAt, window.from),
          lt(memoryRetirement.settledAt, window.to),
        ),
      );
    const forgets = await this.context.db
      .select({
        setId: memoryProposal.writtenSetId,
        name: memoryProposal.writtenName,
        reason: memoryProposal.forgetReason,
        at: memoryProposal.settledAt,
      })
      .from(memoryProposal)
      .where(
        and(
          eq(memoryProposal.teamId, window.teamId),
          eq(memoryProposal.state, 'merged'),
          isNotNull(memoryProposal.forgets),
          gte(memoryProposal.settledAt, window.from),
          lt(memoryProposal.settledAt, window.to),
        ),
      );
    const forgotten = await Promise.all(
      forgets.map(async (row) => {
        const { setId, name, at } = row;

        if (!nonEmpty(setId) || !nonEmpty(name) || !at) {
          return [];
        }

        const revision = firstOf(
          await this.context.db
            .select(REVISION)
            .from(memoryRevision)
            .where(
              and(
                eq(memoryRevision.setId, setId),
                eq(memoryRevision.name, name),
                lt(memoryRevision.stoodFrom, at),
              ),
            )
            .orderBy(desc(memoryRevision.stoodFrom))
            .limit(1),
        );

        return revision ? [{ revision, reason: row.reason ?? '', at }] : [];
      }),
    );

    return {
      standingCount: standing?.memories ?? 0,
      forgotten: [
        ...retired.flatMap((row) =>
          row.at
            ? [
                {
                  revisionId: row.id,
                  key: keyOf(row),
                  body: row.body,
                  reason: row.reason,
                  at: row.at,
                },
              ]
            : [],
        ),
        ...forgotten.flat().map(({ revision, reason, at }) => ({
          revisionId: revision.id,
          key: keyOf(revision),
          body: revision.body,
          reason,
          at,
        })),
      ].sort((one, other) => other.at.getTime() - one.at.getTime()),
    };
  }
}
