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

// Older replays may predate judging being recorded (DOP-77): a price is read from the newest few only.
const PRICED_FROM_NEWEST = 3;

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
    const newest = [...liveReplays]
      .sort((one, other) => other.startedAt.getTime() - one.startedAt.getTime())
      .slice(0, PRICED_FROM_NEWEST);
    const searches = newest.flatMap((each) =>
      each.searchId ? [each.searchId] : [],
    );
    const searchSpends =
      searches.length > 0 ? await this.searchSpends.ofSearches(searches) : [];

    for (const replay of newest) {
      const { searchId } = replay;
      const spends = searchId
        ? searchSpends.filter((each) => each.searchId.equals(searchId))
        : await this.replaySpends.ofReplay(replay.id);
      const price = judgingPerSessionOf(
        this.sessionsOf(replay, spends),
        currency,
      );

      if (price) {
        return price;
      }
    }

    return null;
  }

  // The change judgings of the replay's own runs: a search's ledger also holds its candidates' and its pair judgings.
  private sessionsOf(
    replay: Replay,
    spends: readonly JudgeSession[],
  ): readonly Money[] {
    const runs = new Set(
      replay.entries.flatMap((each) => (each.run ? [each.run.value] : [])),
    );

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
