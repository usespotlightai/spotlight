import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  ReplayJudgeSpend,
  ReplayJudgeSpendRepository,
} from '@replays/domain/repositories/replay-judge-spend.repository';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { replayJudgeSpend } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, gte, inArray } from 'drizzle-orm';

@Injectable()
export class DrizzleReplayJudgeSpends implements ReplayJudgeSpendRepository {
  constructor(private readonly context: DrizzleContext) {}

  async record(spend: ReplayJudgeSpend): Promise<void> {
    const row = {
      workspaceId: spend.workspaceId.value,
      purpose: spend.purpose,
      key: spend.key,
      replayId: spend.replayId.value,
      lineId: spend.lineId.value,
      stationId: spend.stationId.value,
      amount: spend.spent.amount,
      currency: spend.spent.currency,
      spentAt: spend.at,
    };

    await this.context.db
      .insert(replayJudgeSpend)
      .values(row)
      .onConflictDoUpdate({
        target: [
          replayJudgeSpend.workspaceId,
          replayJudgeSpend.purpose,
          replayJudgeSpend.key,
        ],
        set: {
          amount: row.amount,
          currency: row.currency,
        },
      });
  }

  async ofReplays(
    ids: readonly ReplayId[],
  ): Promise<readonly ReplayJudgeSpend[]> {
    if (ids.length === 0) {
      return [];
    }

    return (
      await this.context.db
        .select()
        .from(replayJudgeSpend)
        .where(
          inArray(
            replayJudgeSpend.replayId,
            ids.map((each) => each.value),
          ),
        )
    ).map(spendOf);
  }

  async ofLineSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly ReplayJudgeSpend[]> {
    return (
      await this.context.db
        .select()
        .from(replayJudgeSpend)
        .where(
          and(
            eq(replayJudgeSpend.lineId, lineId.value),
            gte(replayJudgeSpend.spentAt, since),
          ),
        )
    ).map(spendOf);
  }
}

const spendOf = (
  row: typeof replayJudgeSpend.$inferSelect,
): ReplayJudgeSpend => ({
  workspaceId: WorkspaceId.of(row.workspaceId),
  purpose: row.purpose,
  key: row.key,
  replayId: ReplayId.of(row.replayId),
  lineId: LineId.of(row.lineId),
  stationId: StationId.of(row.stationId),
  spent: Money.of(row.amount, row.currency),
  at: row.spentAt,
});
