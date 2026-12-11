import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import type { SettledSession } from '@replays/application/ports/session-outcomes';
import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  replaySpentSoFar,
  searchSpentSoFar,
} from '@replays/domain/services/spent-so-far';
import {
  isProposalAttempt,
  OWN_WORK_ATTEMPT,
} from '@replays/domain/value-objects/judging-attempt';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

interface SpentSoFar {
  readonly spent: Money;
  readonly ceiling: Money;
}

// Once a replay's run is judged, stops the replay when its runs and judging, with whatever shares its ceiling, reached that ceiling: a replay outside a search its own, a search's the whole search's (R10-21).
export class JudgedCeilings {
  constructor(
    private readonly changeJudge: Pick<ChangeJudgePort, 'roundOf'>,
    private readonly pairJudge: Pick<PairJudgePort, 'roundOf'>,
    private readonly replays: ReplayRepository,
    private readonly searches: Pick<SearchRepository, 'find'>,
    private readonly replaySpends: Pick<
      ReplayJudgeSpendRepository,
      'ofReplays'
    >,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly ownWork: Pick<OwnWorkJudgmentRepository, 'newestOf'>,
  ) {}

  async judged(session: SettledSession): Promise<void> {
    const round = this.changeJudge.roundOf(session);

    if (round && isProposalAttempt(round.judging)) {
      return;
    }

    const run = round?.runId ?? this.pairJudge.roundOf(session)?.runId;
    const judgment =
      round?.judging === OWN_WORK_ATTEMPT
        ? await this.ownWork.newestOf(round.runId)
        : null;
    const ran = judgment
      ? await this.replays.find(judgment.replayId)
      : run && (await this.replays.ranAs(run));

    if (!ran || !ran.isDispatching) {
      return;
    }

    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.find(ran.id),
      async (replay) => {
        const soFar = replay.isDispatching
          ? await this.spentSoFarOf(replay)
          : null;

        return soFar
          ? replay.spentSoFarAt(soFar.spent, soFar.ceiling, this.clock.now())
          : replay;
      },
    );
  }

  private async spentSoFarOf(replay: Replay): Promise<SpentSoFar | null> {
    if (replay.searchId) {
      const search = await this.searches.find(replay.searchId);

      if (!search) {
        return null;
      }

      const others = await this.replays.findMany(
        search.unendedReplays.filter((each) => !each.equals(replay.id)),
      );

      return {
        spent: searchSpentSoFar(search, [replay, ...others], [search.judged]),
        ceiling: search.budget.ceiling,
      };
    }
    // A calibration, a replay that grows one, and a check's replays spend their own ceiling.
    if (replay.spendsOwnCeiling) {
      const spends = await this.replaySpends.ofReplays([replay.id]);

      return {
        spent: replaySpentSoFar(
          replay,
          spends.map((each) => each.spent),
        ),
        ceiling: replay.ceiling,
      };
    }

    return null;
  }
}
