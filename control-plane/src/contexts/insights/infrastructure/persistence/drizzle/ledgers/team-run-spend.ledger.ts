import type {
  TeamRunSpend,
  TeamRunSpendPort,
} from '@insights/application/ports/team-run-spend.port';
import type { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import { inScope } from '@insights/infrastructure/persistence/drizzle/deletion-scope.sql';
import { teamRunSpend } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { sql } from 'drizzle-orm';

@Injectable()
export class DrizzleTeamRunSpend implements TeamRunSpendPort {
  constructor(private readonly context: DrizzleContext) {}

  async spent(run: TeamRunSpend): Promise<void> {
    const values = {
      source: run.source,
      attempt: run.attempt,
      harnessCost: run.harnessSpend?.amount ?? null,
      harnessCurrency: run.harnessSpend?.currency ?? null,
      meteredCalls: run.metered.calls,
      meteredCost: run.metered.cost?.amount ?? null,
      meteredCurrency: run.metered.cost?.currency ?? null,
      spentAt: run.spentAt,
    };

    await this.context.db
      .insert(teamRunSpend)
      .values({
        runId: run.runId.value,
        workspaceId: run.workspaceId.value,
        teamId: run.teamId.value,
        ...values,
      })
      .onConflictDoUpdate({
        target: teamRunSpend.runId,
        set: values,
        setWhere: sql`${teamRunSpend.attempt} <= excluded.attempt`,
      });
  }

  async removeIn(scope: DeletionScope): Promise<void> {
    await this.context.db
      .delete(teamRunSpend)
      .where(inScope(teamRunSpend, scope));
  }
}
