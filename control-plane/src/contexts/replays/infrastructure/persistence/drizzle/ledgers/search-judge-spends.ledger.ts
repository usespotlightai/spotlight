import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  SearchJudgeSpend,
  SearchJudgeSpendRepository,
} from '@replays/domain/repositories/search-judge-spend.repository';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { searchJudgeSpend } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { inArray } from 'drizzle-orm';

@Injectable()
export class DrizzleSearchJudgeSpends implements SearchJudgeSpendRepository {
  constructor(private readonly context: DrizzleContext) {}

  async record(spend: SearchJudgeSpend): Promise<void> {
    const row = {
      workspaceId: spend.workspaceId.value,
      purpose: spend.purpose,
      key: spend.key,
      searchId: spend.searchId.value,
      amount: spend.spent.amount,
      currency: spend.spent.currency,
      spentAt: spend.at,
    };

    await this.context.db
      .insert(searchJudgeSpend)
      .values(row)
      .onConflictDoUpdate({
        target: [
          searchJudgeSpend.workspaceId,
          searchJudgeSpend.purpose,
          searchJudgeSpend.key,
        ],
        set: {
          amount: row.amount,
          currency: row.currency,
          spentAt: row.spentAt,
        },
      });
  }

  async ofSearches(
    ids: readonly SearchId[],
  ): Promise<readonly SearchJudgeSpend[]> {
    if (ids.length === 0) {
      return [];
    }

    return (
      await this.context.db
        .select()
        .from(searchJudgeSpend)
        .where(
          inArray(
            searchJudgeSpend.searchId,
            ids.map((each) => each.value),
          ),
        )
    ).map((row) => ({
      workspaceId: WorkspaceId.of(row.workspaceId),
      purpose: row.purpose,
      key: row.key,
      searchId: SearchId.of(row.searchId),
      spent: Money.of(row.amount, row.currency),
      at: row.spentAt,
    }));
  }
}
