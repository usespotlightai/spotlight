import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { JudgeBudgetWaitRepository } from '@replays/domain/repositories/judge-budget-wait.repository';
import { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { judgeBudgetWait } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq } from 'drizzle-orm';

type WaitRow = typeof judgeBudgetWait.$inferSelect;

const waitOf = (row: WaitRow): JudgeBudgetWait =>
  JudgeBudgetWait.of({
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    kind: row.kind,
    estimate: Money.of(row.estimateAmount, row.currency),
    committed: Money.of(row.committedAmount, row.currency),
    ceiling: Money.of(row.ceilingAmount, row.currency),
    sized: row.sized,
    at: row.recordedAt,
  });

@Injectable()
export class DrizzleJudgeBudgetWaits implements JudgeBudgetWaitRepository {
  constructor(private readonly context: DrizzleContext) {}

  async atStation(stationId: StationId): Promise<JudgeBudgetWait | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(judgeBudgetWait)
        .where(eq(judgeBudgetWait.stationId, stationId.value)),
    );

    return found ? waitOf(found) : null;
  }

  async atLine(lineId: LineId): Promise<readonly JudgeBudgetWait[]> {
    const rows = await this.context.db
      .select()
      .from(judgeBudgetWait)
      .where(eq(judgeBudgetWait.lineId, lineId.value));

    return rows.map(waitOf);
  }

  async record(wait: JudgeBudgetWait): Promise<void> {
    const { station } = wait;
    const columns = {
      workspaceId: station.workspaceId.value,
      teamId: station.teamId.value,
      lineId: station.lineId.value,
      kind: wait.kind,
      estimateAmount: wait.estimate.amount,
      committedAmount: wait.committed.amount,
      ceilingAmount: wait.ceiling.amount,
      currency: wait.ceiling.currency,
      sized: wait.sized,
      recordedAt: wait.at,
    };

    await this.context.db
      .insert(judgeBudgetWait)
      .values({ stationId: station.stationId.value, ...columns })
      .onConflictDoUpdate({ target: judgeBudgetWait.stationId, set: columns });
  }

  async clearAtStation(stationId: StationId): Promise<void> {
    await this.context.db
      .delete(judgeBudgetWait)
      .where(eq(judgeBudgetWait.stationId, stationId.value));
  }

  async clearAtLine(lineId: LineId): Promise<void> {
    await this.context.db
      .delete(judgeBudgetWait)
      .where(eq(judgeBudgetWait.lineId, lineId.value));
  }

  async clearOfTeam(teamId: TeamId): Promise<void> {
    await this.context.db
      .delete(judgeBudgetWait)
      .where(eq(judgeBudgetWait.teamId, teamId.value));
  }
}
