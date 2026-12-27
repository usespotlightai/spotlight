import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  ReplayJudgeSpend,
  ReplayJudgeSpendRepository,
} from '@replays/domain/repositories/replay-judge-spend.repository';
import { monthJudgingOf } from '@replays/domain/services/month-judging';
import { SECOND_JUDGING } from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { sessionsOfJudging } from '@replays/infrastructure/judging/assist-rounds';
import {
  replay,
  replayJudgeSpend,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, gte, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';

const { purpose, keys } = sessionsOfJudging(SECOND_JUDGING);

const ofASecondJudging = and(
  eq(replayJudgeSpend.purpose, purpose),
  sql`${replayJudgeSpend.key} ~ ${keys}`,
);

const YES_OR_NO = [true, false] as const;

// What monthJudgingOf says of each kind of replay outside a search.
const countedInMonth = or(
  ...YES_OR_NO.flatMap((liveCandidate) =>
    YES_OR_NO.flatMap((baseline) => {
      const counted = monthJudgingOf({
        searchId: null,
        liveCandidate,
        baseline,
      });

      return counted === 'none'
        ? []
        : [
            and(
              eq(replay.liveCandidate, liveCandidate),
              eq(replay.baseline, baseline),
              counted === 'second' ? ofASecondJudging : undefined,
            ),
          ];
    }),
  ),
);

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

  async ofLineCountedSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly ReplayJudgeSpend[]> {
    return (
      await this.context.db
        .select({ spend: replayJudgeSpend })
        .from(replayJudgeSpend)
        .innerJoin(replay, eq(replay.id, replayJudgeSpend.replayId))
        .where(
          and(
            eq(replayJudgeSpend.lineId, lineId.value),
            gte(replayJudgeSpend.spentAt, since),
            isNull(replay.searchId),
            countedInMonth,
          ),
        )
    ).map((row) => spendOf(row.spend));
  }

  async ofReplays(
    ids: readonly ReplayId[],
  ): Promise<readonly ReplayJudgeSpend[]> {
    return ids.length === 0
      ? []
      : this.where(
          inArray(
            replayJudgeSpend.replayId,
            ids.map((each) => each.value),
          ),
        );
  }

  private async where(
    condition: SQL | undefined,
  ): Promise<readonly ReplayJudgeSpend[]> {
    return (
      await this.context.db.select().from(replayJudgeSpend).where(condition)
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
