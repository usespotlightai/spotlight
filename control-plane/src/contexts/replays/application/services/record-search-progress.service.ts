import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import type { ReplaySpendChanged } from '@replays/domain/events/replay-spend-changed.event';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  dropsPattern,
  reproductionOf,
} from '@replays/domain/services/pattern-recurrence';
import { chargeOf } from '@replays/domain/services/replay-charge';
import {
  improvedOnBestBefore,
  seedJudgedNone,
} from '@replays/domain/services/search-improvement';
import {
  reconciled,
  type SeenRun,
  searchRunEnding,
} from '@replays/domain/services/search-reconciliation';
import type { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { RunResult } from '@replays/domain/value-objects/replay-ending';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface SearchRunEnded {
  readonly runId: string;
  readonly outcome: RunResult;
  readonly asked: boolean;
  readonly started: boolean;
  readonly endedAt: Date;
}

export class RecordSearchProgress {
  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly healths: SetHealths,
    private readonly calibrations: ReplayCalibrations,
    private readonly signalled: SignalledReplays,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  replayEnded(event: ReplayEnded): Promise<void> {
    const { searchId } = event;

    if (!searchId) {
      return Promise.resolve();
    }

    return this.changing(searchId, async (search) => {
      const replays = await this.replays.ofSearch(search.id);
      const replay = replays.find((each) => each.id.equals(event.replayId));
      const { minGain } = await this.healths.standardAt(search.station);
      const outcomes = replays.map((each) => each.outcome());

      return search.recordReplayEndState(
        event.replayId,
        event.state,
        replay
          ? chargeOf(replay)
          : { spent: Money.none(search.budget.ceiling.currency), unpriced: 0 },
        this.clock.now(),
        this.runIds,
        search.aim === null
          ? improvedOnBestBefore(search, event.replayId, outcomes, minGain)
          : await this.cutPattern(search, event.replayId, outcomes),
        seedJudgedNone(search, event.replayId, outcomes),
        await this.seedUncalibrated(search, event.replayId, replays),
      );
    });
  }

  replaySpendChanged(event: ReplaySpendChanged): Promise<void> {
    return this.changing(event.searchId, async (search) => {
      const replay = await this.replays.find(event.replayId);

      return replay
        ? search.replaySpent(event.replayId, chargeOf(replay))
        : search;
    });
  }

  async runEnded(event: SearchRunEnded): Promise<void> {
    const run = RunId.of(event.runId);
    const search = await this.searches.ranAs(run);

    if (search) {
      await this.changing(search.id, async (fresh) =>
        fresh.recordRunEnd(
          run,
          searchRunEnding(event),
          event.endedAt,
          this.runIds,
        ),
      );
    }
  }

  async usageRecorded(runId: string, spent: ModelSpent): Promise<void> {
    const run = RunId.of(runId);
    const search = await this.searches.ranAs(run);

    if (search) {
      await this.changing(search.id, async (fresh) =>
        fresh.recordAgentSpend(run, spent, this.clock.now(), this.runIds),
      );
    }
  }

  reconcile(seen: Search, runs: readonly SeenRun[]): Promise<void> {
    return this.changing(seen.id, async (fresh) => {
      const replays = await this.replays.ofSearch(fresh.id);
      const seed = replays.find((each) => fresh.seed.replay.is(each.id));

      return reconciled(
        fresh,
        replays,
        runs,
        (await this.healths.standardAt(fresh.station)).minGain,
        this.clock.now(),
        this.runIds,
        seed !== undefined &&
          !seed.isDispatching &&
          (await this.seedUncalibrated(fresh, seed.id, replays)),
      );
    });
  }

  private seedUncalibrated(
    search: Search,
    replayId: ReplayId,
    replays: readonly Replay[],
  ): Promise<boolean> {
    return search.seed.replay.is(replayId) && !search.seed.replay.hasEnded
      ? this.calibrations.seedUncalibrated(search, replays)
      : Promise.resolve(false);
  }

  private readonly runIds = (): RunId => RunId.of(this.ids.generate());

  // In a pattern search, a candidate improved when its searched replays cut the pattern against the seed's.
  private async cutPattern(
    search: Search,
    replayId: ReplayId,
    outcomes: readonly ReplayOutcome[],
  ): Promise<boolean> {
    const proposal = search.proposals.find((each) => each.replay.is(replayId));
    const drops = proposal
      ? await this.signalled.dropsOf(search, outcomes)
      : null;
    const drop = proposal && drops?.get(proposal.candidateId.value);

    return drop ? dropsPattern(drop) : false;
  }

  // A search that aims at a pattern goes on only once its seed's replays reproduce it.
  private async reproducing(search: Search): Promise<Search> {
    const { aim } = search;

    if (!search.awaitsReproduction || aim === null) {
      return search;
    }

    const seed = await this.replays.find(search.seed.replay.replayId);
    const runs = await this.signalled.of(search, seed?.outcome() ?? null);

    if (runs === null) {
      return search;
    }

    return search.reproduced(
      reproductionOf(aim, runs),
      this.clock.now(),
      this.runIds,
    );
  }

  private changing(
    searchId: SearchId,
    change: (search: Search) => Promise<Search>,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(searchId);

      if (!search) {
        return;
      }

      const changed = await this.reproducing(await change(search));

      if (changed !== search) {
        await this.searches.save(changed);
      }
    });
  }
}
