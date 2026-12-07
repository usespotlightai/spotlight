import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { SearchJudgeSpendRepository } from '@replays/domain/repositories/search-judge-spend.repository';
import { judgingPerSessionOf } from '@replays/domain/services/judging-price';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface JudgeSession {
  readonly workspaceId: WorkspaceId;
  readonly purpose: string;
  readonly key: string;
  readonly spent: Money;
}

// What a session of a station's judge costs, priced the way its runs are: from the newest replay of the live config whose runs it judged (R10-13).
export class JudgingPrices {
  constructor(
    private readonly searchSpends: Pick<
      SearchJudgeSpendRepository,
      'ofSearches'
    >,
    private readonly replaySpends: Pick<ReplayJudgeSpendRepository, 'ofReplay'>,
    private readonly changeJudge: Pick<ChangeJudgePort, 'roundOf'>,
  ) {}

  async perSessionOf(
    liveReplays: readonly Replay[],
    currency: string,
  ): Promise<Money | null> {
    const newestFirst = [...liveReplays].sort(
      (one, other) => other.startedAt.getTime() - one.startedAt.getTime(),
    );

    for (const replay of newestFirst) {
      const price = judgingPerSessionOf(
        await this.sessionsOf(replay),
        currency,
      );

      if (price) {
        return price;
      }
    }

    return null;
  }

  // The change judgings of the replay's own runs: a search's ledger also holds its candidates' and its pair judgings.
  private async sessionsOf(replay: Replay): Promise<readonly Money[]> {
    const runs = new Set(
      replay.entries.flatMap((each) => (each.run ? [each.run.value] : [])),
    );
    const spends: readonly JudgeSession[] = replay.searchId
      ? await this.searchSpends.ofSearches([replay.searchId])
      : await this.replaySpends.ofReplay(replay.id);

    return spends
      .filter((each) => {
        const round = this.changeJudge.roundOf({
          workspaceId: each.workspaceId.value,
          purpose: each.purpose,
          key: each.key,
        });

        return round !== null && runs.has(round.runId.value);
      })
      .map((each) => each.spent);
  }
}
