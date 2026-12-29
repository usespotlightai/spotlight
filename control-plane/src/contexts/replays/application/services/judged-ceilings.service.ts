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
  ceilingStopsJudging,
  type JudgingAtCeiling,
  judgingAtCeilingOf,
  replaySpentSoFar,
  searchSpentSoFar,
} from '@replays/domain/services/spent-so-far';
import {
  isProposalAttempt,
  type JudgingAttempt,
  OWN_WORK_ATTEMPT,
} from '@replays/domain/value-objects/judging-attempt';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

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
    const ran = run && (await this.replayJudging(run, round?.judging ?? null));

    if (!ran || !ran.isDispatching) {
      return;
    }

    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.locked(ran.id),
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

  // What a judging of the run does for a replay, or a search, already at its ceiling (R11-P1-78): a paused calibration holds it; a judge proposal's marks spend their own budget.
  async judgingAtCeiling(
    run: RunId,
    attempt: JudgingAttempt,
  ): Promise<JudgingAtCeiling> {
    if (isProposalAttempt(attempt)) {
      return 'judges';
    }

    const replay = await this.replayJudging(run, attempt);

    if (!replay) {
      return 'judges';
    }
    if (ceilingStopsJudging(replay, null, null)) {
      return judgingAtCeilingOf(replay, null, null);
    }

    const search = replay.searchId
      ? await this.searches.find(replay.searchId)
      : null;

    // What was spent is read only when the replay and its search do not already say.
    if (ceilingStopsJudging(replay, search, null)) {
      return judgingAtCeilingOf(replay, search, null);
    }

    // A calibration stopped while paused stays bound by the ceiling it paused at.
    return replay.isDispatching || replay.isPaused || replay.stoppedWhilePausing
      ? judgingAtCeilingOf(replay, search, await this.spentSoFarOf(replay))
      : 'judges';
  }

  // The replay whose ceiling pays for judging the run: the calibration whose original it is, for its own work, else the one that ran it.
  private async replayJudging(
    run: RunId,
    attempt: JudgingAttempt | null,
  ): Promise<Replay | null> {
    if (attempt === OWN_WORK_ATTEMPT) {
      const judgment = await this.ownWork.newestOf(run);

      return judgment ? this.replays.find(judgment.replayId) : null;
    }

    return this.replays.ranAs(run);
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
