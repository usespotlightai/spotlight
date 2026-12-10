import type { MemoryUsesPort } from '@memory/application/ports/memory-uses.port';
import type { MemoryUses } from '@memory/domain/entities/memory-uses.entity';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemoryUse } from '@memory/domain/value-objects/memory-use';
import { memoryUse } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { and, asc, countDistinct, eq, inArray, max } from 'drizzle-orm';

@Injectable()
export class DrizzleMemoryUses implements MemoryUsesPort {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async record(uses: MemoryUses): Promise<void> {
    await this.context.inTransaction(async () => {
      const inserted = await this.context.db
        .insert(memoryUse)
        .values(
          uses.memories.map((each) => ({
            revisionId: each.revisionId.value,
            runId: uses.run.id.value,
            via: uses.via,
            at: uses.at,
          })),
        )
        .onConflictDoNothing()
        .returning({ revisionId: memoryUse.revisionId });
      const used = uses.usedFirst(
        inserted.map((row) => MemoryRevisionId.of(row.revisionId)),
      );

      if (used) {
        await this.events.dispatch([used]);
      }
    });
  }

  async usedBy(
    runId: RunId,
    vias: readonly MemoryUse[],
  ): Promise<readonly MemoryRevisionId[]> {
    const rows = await this.context.db
      .select({ revisionId: memoryUse.revisionId })
      .from(memoryUse)
      .where(
        and(
          eq(memoryUse.runId, runId.value),
          inArray(memoryUse.via, [...vias]),
        ),
      )
      .orderBy(asc(memoryUse.at));

    return [...new Set(rows.map((row) => row.revisionId))].map((each) =>
      MemoryRevisionId.of(each),
    );
  }

  async runsUsing(
    revisions: readonly MemoryRevisionId[],
    vias?: readonly MemoryUse[],
  ): Promise<ReadonlyMap<string, number>> {
    if (revisions.length === 0) {
      return new Map();
    }

    const rows = await this.context.db
      .select({
        revisionId: memoryUse.revisionId,
        runs: countDistinct(memoryUse.runId),
      })
      .from(memoryUse)
      .where(
        and(
          inArray(
            memoryUse.revisionId,
            revisions.map((each) => each.value),
          ),
          vias ? inArray(memoryUse.via, [...vias]) : undefined,
        ),
      )
      .groupBy(memoryUse.revisionId);

    return new Map(rows.map((row) => [row.revisionId, row.runs]));
  }

  async lastUsed(
    revisions: readonly MemoryRevisionId[],
  ): Promise<ReadonlyMap<string, Date>> {
    if (revisions.length === 0) {
      return new Map();
    }

    const rows = await this.context.db
      .select({ revisionId: memoryUse.revisionId, at: max(memoryUse.at) })
      .from(memoryUse)
      .where(
        inArray(
          memoryUse.revisionId,
          revisions.map((each) => each.value),
        ),
      )
      .groupBy(memoryUse.revisionId);

    return new Map(
      rows.flatMap((row) =>
        row.at ? [[row.revisionId, row.at] as const] : [],
      ),
    );
  }
}
