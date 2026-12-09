import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { SearchJudgeSpendRepository } from '@replays/domain/repositories/search-judge-spend.repository';
import {
  type JudgePricing,
  type JudgeSession,
  judgingPriceOf,
  replaysPricingJudge,
} from '@replays/domain/services/judging-price';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface JudgeSpend {
  readonly workspaceId: WorkspaceId;
  readonly purpose: string;
  readonly key: string;
  readonly spent: Money;
}

// Reads the judge sessions that price a station's judge from the search and calibration ledgers; the domain picks the price (R10-13).
export class JudgingPrices {
  constructor(
    private readonly searchSpends: Pick<
      SearchJudgeSpendRepository,
      'ofSearches'
    >,
    private readonly replaySpends: Pick<
      ReplayJudgeSpendRepository,
      'ofReplays'
    >,
    private readonly changeJudge: Pick<ChangeJudgePort, 'roundOf'>,
  ) {}

  async perSessionOf(
    pricing: JudgePricing,
    currency: string,
  ): Promise<Money | null> {
    const replays = replaysPricingJudge(pricing);
    const searches = replays.flatMap((each) =>
      each.searchId ? [each.searchId] : [],
    );
    const calibrations = replays.flatMap((each) =>
      each.searchId ? [] : [each.id],
    );
    // One after the other: inside a transaction both reads share one client (pg@9 rejects overlapping queries).
    const searchSpends = await this.searchSpends.ofSearches(searches);
    const replaySpends = await this.replaySpends.ofReplays(calibrations);

    return judgingPriceOf(
      pricing,
      (replay) => {
        const { searchId } = replay;

        return (
          searchId
            ? searchSpends.filter((each) => each.searchId.equals(searchId))
            : replaySpends.filter((each) => each.replayId.equals(replay.id))
        ).map((each) => this.sessionOf(each));
      },
      currency,
    );
  }

  // The run a session judged, as the change judge's own key names it.
  private sessionOf(spend: JudgeSpend): JudgeSession {
    const round = this.changeJudge.roundOf({
      workspaceId: spend.workspaceId.value,
      purpose: spend.purpose,
      key: spend.key,
    });

    return { runId: round?.runId ?? null, spent: spend.spent };
  }
}
