import type {
  AppliedCommit,
  AppliedCommitLedgerPort,
  AppliedCommitScope,
} from '@lines/application/ports/applied-commit-ledger.port';
import type {
  AppliedCommitsPort,
  AppliedWindow,
} from '@lines/application/ports/applied-commits.port';
import { appliedCommit } from '@lines/infrastructure/persistence/drizzle/schemas/applied-commit.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { and, asc, desc, eq, gt, lte } from 'drizzle-orm';

@Injectable()
export class DrizzleAppliedCommits
  implements AppliedCommitsPort, AppliedCommitLedgerPort
{
  constructor(private readonly context: DrizzleContext) {}

  async record(applied: AppliedCommit): Promise<void> {
    if (applied.stationIds.length === 0) {
      return;
    }

    await this.context.db
      .insert(appliedCommit)
      .values(
        applied.stationIds.map((stationId) => ({
          lineId: applied.lineId.value,
          lineVersion: applied.lineVersion,
          stationId: stationId.value,
          workspaceId: applied.workspaceId.value,
          teamId: applied.teamId.value,
          repository: applied.commit.repository.value,
          sha: applied.commit.sha,
          appliedAt: applied.appliedAt,
        })),
      )
      .onConflictDoNothing();
  }

  async erase(scope: AppliedCommitScope): Promise<void> {
    await this.context.db
      .delete(appliedCommit)
      .where(
        scope.kind === 'line'
          ? eq(appliedCommit.lineId, scope.lineId.value)
          : scope.kind === 'team'
            ? and(
                eq(appliedCommit.workspaceId, scope.workspaceId.value),
                eq(appliedCommit.teamId, scope.teamId.value),
              )
            : eq(appliedCommit.workspaceId, scope.workspaceId.value),
      );
  }

  async lastAppliedWithin(window: AppliedWindow): Promise<SourceCommit | null> {
    const row = firstOf(
      await this.context.db
        .select({
          repository: appliedCommit.repository,
          sha: appliedCommit.sha,
        })
        .from(appliedCommit)
        .where(
          and(
            eq(appliedCommit.stationId, window.stationId.value),
            gt(appliedCommit.appliedAt, window.after),
            lte(appliedCommit.appliedAt, window.upTo),
          ),
        )
        .orderBy(desc(appliedCommit.appliedAt), desc(appliedCommit.lineVersion))
        .limit(1),
    );

    return row ? SourceCommit.of(row) : null;
  }

  async firstAppliedAt(window: AppliedWindow): Promise<Date | null> {
    const row = firstOf(
      await this.context.db
        .select({ appliedAt: appliedCommit.appliedAt })
        .from(appliedCommit)
        .where(
          and(
            eq(appliedCommit.stationId, window.stationId.value),
            gt(appliedCommit.appliedAt, window.after),
            lte(appliedCommit.appliedAt, window.upTo),
          ),
        )
        .orderBy(asc(appliedCommit.appliedAt))
        .limit(1),
    );

    return row?.appliedAt ?? null;
  }
}
