import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import type { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import type { ReplaySpendChanged } from '@replays/domain/events/replay-spend-changed.event';
import { PatternSignalsUnreadError } from '@replays/domain/exceptions/pattern-signals-unread.error';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { CalibrationLack } from '@replays/domain/services/calibration-lack';
import { rungPasses } from '@replays/domain/services/cost-ladder';
import {
  dropsPattern,
  type PatternDrop,
  patternTasksReplayed,
  reproductionOf,
  type SignalledRun,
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
import { scoresOf } from '@replays/domain/services/search-scores';
import { unstartedTasksOf } from '@replays/domain/services/started-runs';
import type { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { RunResult } from '@replays/domain/value-objects/replay-ending';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface SearchRunEnded {
  readonly runId: string;
  readonly outcome: RunResult;
  readonly asked: boolean;
  readonly started: boolean;
  readonly endedAt: Date;
}

interface PatternRead {
  readonly seedRuns: readonly SignalledRun[] | null;
  // The tasks of the seed's runs whose agent never started, when its runs were read.
  readonly seedUnstarted: readonly TaskId[];
  // The seed had ended when its runs were read.
  readonly seedEnded: boolean;
  readonly drops: ReadonlyMap<string, PatternDrop> | null;
}

interface PatternWants {
  readonly seed: boolean;
  readonly drops: boolean;
}

const NO_PATTERN_READ: PatternRead = {
  seedRuns: null,
  seedUnstarted: [],
  seedEnded: false,
  drops: null,
};

export class RecordSearchProgress {
  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly healths: SetHealths,
    private readonly calibrations: ReplayCalibrations,
    private readonly signalled: SignalledReplays,
    private readonly thresholds: SearchThresholds,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  replayEnded(event: ReplayEnded): Promise<void> {
    const { searchId } = event;

    if (!searchId) {
      return Promise.resolve();
    }

    return this.changing(
      searchId,
      async (search, read) => {
        const replays = await this.replays.ofSearch(search.id);
        const replay = replays.find((each) => each.id.equals(event.replayId));
        const { minGain, threshold } = await this.healths.standardAt(
          search.station,
        );
        const outcomes = replays.map((each) => each.outcome());
        const improved =
          search.aim === null || search.aim.provesOnCanary
            ? improvedOnBestBefore(search, event.replayId, outcomes, minGain)
            : this.cutPattern(search, event.replayId, read.drops);

        return search.recordReplayEndState(
          event.replayId,
          event.state,
          replay
            ? chargeOf(replay)
            : {
                spent: Money.none(search.budget.ceiling.currency),
                unpriced: 0,
              },
          this.clock.now(),
          this.runIds,
          search.stepsDownTheLadder
            ? await this.rungPassed(search, event.replayId, {
                cut: improved,
                outcomes,
                minGain,
                threshold,
              })
            : improved,
          seedJudgedNone(search, event.replayId, outcomes),
          await this.seedUncalibrated(search, event.replayId, replays),
        );
      },
      { seed: true, drops: true },
    );
  }

  // A seed entry ended: once the pattern's tasks, which run first, all did, the search can tell whether its seed reproduces the pattern.
  async entryConcluded(event: ReplayEntryConcluded): Promise<void> {
    const replay = await this.replays.find(event.replayId);
    const searchId = replay?.searchId;
    const search = searchId ? await this.searches.find(searchId) : null;

    if (
      searchId &&
      search?.wantsReproduction === true &&
      search.seed.replay.is(event.replayId)
    ) {
      await this.changing(searchId, async (search) => search, {
        seed: true,
        drops: false,
      });
    }
  }

  replaySpendChanged(event: ReplaySpendChanged): Promise<void> {
    return this.changing(
      event.searchId,
      async (search) => {
        const replay = await this.replays.find(event.replayId);

        return replay
          ? search.replaySpent(event.replayId, chargeOf(replay))
          : search;
      },
      // A seed run ended: maybe the last of the pattern's tasks.
      { seed: true, drops: false },
    );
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
    return this.changing(
      seen.id,
      async (fresh) => {
        const replays = await this.replays.ofSearch(fresh.id);
        const seed = replays.find((each) => fresh.seed.replay.is(each.id));

        return reconciled(
          fresh,
          replays,
          runs,
          (await this.healths.standardAt(fresh.station)).minGain,
          this.clock.now(),
          this.runIds,
          seed !== undefined && !seed.isDispatching
            ? await this.seedUncalibrated(fresh, seed.id, replays)
            : null,
        );
      },
      { seed: true, drops: false },
    );
  }

  private seedUncalibrated(
    search: Search,
    replayId: ReplayId,
    replays: readonly Replay[],
  ): Promise<CalibrationLack | null> {
    return search.seed.replay.is(replayId) && !search.seed.replay.hasEnded
      ? this.calibrations.seedUncalibrated(search, replays)
      : Promise.resolve(null);
  }

  private readonly runIds = (): RunId => RunId.of(this.ids.generate());

  // On a cost ladder, a rung passed once it also regressed on no more searched tasks than the limit allows, so that a dearer rung is tried after it (R11-P2-75).
  private async rungPassed(
    search: Search,
    replayId: ReplayId,
    read: {
      readonly cut: boolean;
      readonly outcomes: readonly ReplayOutcome[];
      readonly minGain: number;
      readonly threshold: ReplayThreshold | null;
    },
  ): Promise<boolean> {
    const proposal = search.proposals.find((each) => each.replay.is(replayId));

    if (!proposal || !read.cut) {
      return false;
    }

    const scored = scoresOf(
      search,
      read.outcomes,
      read.minGain,
    ).candidates.find((each) => each.candidateId.equals(proposal.candidateId));

    return rungPasses({
      cut: read.cut,
      regressions: scored?.regressions.searched ?? null,
      threshold: this.thresholds.thresholdOf(
        search,
        read.threshold,
        await this.thresholds.sizingOf(search),
      ),
    });
  }

  // In a pattern search, a candidate improved when its searched replays cut the pattern against the seed's.
  private cutPattern(
    search: Search,
    replayId: ReplayId,
    drops: ReadonlyMap<string, PatternDrop> | null,
  ): boolean {
    const proposal = search.proposals.find((each) => each.replay.is(replayId));

    if (!proposal) {
      return false;
    }
    if (drops === null) {
      throw new PatternSignalsUnreadError(search.id.value);
    }

    const drop = drops.get(proposal.candidateId.value);

    return drop ? dropsPattern(drop) : false;
  }

  // Scored before the search is locked, so a slow signals read holds no lock: the seed's runs while the search may still wait for them, and how far each candidate cut the pattern.
  private async patternReadOf(
    searchId: SearchId,
    wants: PatternWants,
  ): Promise<PatternRead> {
    const seen = await this.searches.find(searchId);

    // Proposing for a canary scores no run on the pattern.
    if (
      !seen ||
      seen.aim === null ||
      seen.aim.provesOnCanary ||
      (!wants.seed && !wants.drops)
    ) {
      return NO_PATTERN_READ;
    }

    const outcomes = (await this.replays.ofSearch(seen.id)).map((each) =>
      each.outcome(),
    );
    const seed = outcomes.find((each) => seen.seed.replay.is(each.id)) ?? null;

    // Known once the seed replayed the pattern's tasks, which it runs first, or once it ended. A conditional signal is weighed against the other tasks, so it waits for the whole seed; any other waits for it too when it recurs. A judged claim waits for the marks of every run that ended, which the judge may still be working after a seed stopped at its ceiling.
    const known =
      seed !== null &&
      !seed.entries.some((each) => each.hasEnded && each.claimMarking) &&
      (seed.endedAt !== null ||
        (seen.aim.gate !== 'conditional' &&
          patternTasksReplayed(seen.aim, seed.entries)));

    return {
      seedRuns:
        wants.seed && seen.aim.reproduction === null && known
          ? await this.signalled.of(seen, seed)
          : null,
      seedUnstarted: unstartedTasksOf(seed),
      seedEnded: seed !== null && seed.endedAt !== null,
      drops: wants.drops ? await this.signalled.dropsOf(seen, outcomes) : null,
    };
  }

  // A search that aims at a pattern goes on only once its seed's replays reproduce it, and stops before the rest of its seed when they do not.
  private reproducing(search: Search, read: PatternRead): Search {
    const { aim } = search;

    if (!search.wantsReproduction || aim === null || read.seedRuns === null) {
      return search;
    }

    return search.reproduced(
      reproductionOf(
        aim,
        read.seedRuns,
        search.split.heldOut.map((each) => each.taskId),
        read.seedUnstarted,
      ),
      this.clock.now(),
      this.runIds,
      read.seedEnded,
    );
  }

  private async changing(
    searchId: SearchId,
    change: (search: Search, read: PatternRead) => Promise<Search>,
    wants: PatternWants = { seed: false, drops: false },
  ): Promise<void> {
    const read = await this.patternReadOf(searchId, wants);

    return this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(searchId);

      if (!search) {
        return;
      }

      // Before the change too: a seed that ends at its ceiling may end the search, and its pattern needs a verdict first.
      const changed = this.reproducing(
        await change(this.reproducing(search, read), read),
        read,
      );

      if (changed !== search) {
        await this.searches.save(changed);
      }
    });
  }
}
