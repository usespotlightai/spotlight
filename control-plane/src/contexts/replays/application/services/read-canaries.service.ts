import type {
  CanaryPatternReading,
  CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import type {
  CanaryRunRef,
  CanaryRunsPort,
} from '@replays/application/ports/canary-runs.port';
import type { CanaryStationsPort } from '@replays/application/ports/canary-stations.port';
import type { RunSettlementsPort } from '@replays/application/ports/run-settlements.port';
import { reviseCanary } from '@replays/application/services/canary-revisions';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import { CanaryVersionConflictError } from '@replays/domain/exceptions/canary-version-conflict.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { canaryCutShortBy } from '@replays/domain/services/canary-cut-short';
import {
  type CanaryRun,
  canaryPatternRunsOf,
  canaryReadingOf,
  type PatternSource,
} from '@replays/domain/services/canary-reading';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { CanaryEnding } from '@replays/domain/value-objects/canary-state';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

const CANARY_READ_EVERY_MS = 10 * 60_000;

// Compares each running canary's arms on their settled runs, and ends it once that is clear or its window ran out.
export class ReadCanaries implements PendingJobsPort {
  readonly name = 'Reading canaries';

  constructor(
    private readonly canaries: CanaryRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly stations: CanaryStationsPort,
    private readonly configs: StationConfigs,
    private readonly runs: CanaryRunsPort,
    private readonly settlements: RunSettlementsPort,
    private readonly searches: SearchRepository,
    private readonly patterns: CanaryPatternsPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();

    for (const canary of await this.canaries.running()) {
      if (this.due(canary, now)) {
        await this.read(canary).catch((error: unknown) => {
          // Whoever saved it first read or ended it: the next read sees what it did.
          if (!(error instanceof CanaryVersionConflictError)) {
            this.warned(error, canary);
          }
        });
      }
    }
  }

  // A canary's variant runs the whole block its pull request proposes, so a live change it was not proved on stops it at once, not at its next read: else its tasks would undo the team's newer live values (R11-P2-95).
  async lineChanged(lineId: LineId): Promise<void> {
    const failures: unknown[] = [];

    for (const canary of await this.canaries.running()) {
      if (canary.station.lineId.equals(lineId)) {
        await this.cutShort(canary).catch((error: unknown) => {
          this.warned(error, canary);
          failures.push(error);
        });
      }
    }

    // The others are stopped. The event is delivered again for those that could not be.
    if (failures.length > 0) {
      throw failures[0];
    }
  }

  // A live config that changed while a canary started may have been told of before the canary was there to stop, so it is looked at again once it is.
  async started(id: CanaryId): Promise<void> {
    const canary = await this.canaries.find(id);

    if (canary) {
      await this.cutShort(canary);
    }
  }

  async read(loaded: Canary): Promise<Canary> {
    const canary = await this.cutShort(loaded);

    if (!canary?.isRunning) {
      return canary ?? loaded;
    }

    const now = this.clock.now();
    const { runs, patternFrom } = await this.runsOf(canary);
    // Its runs take a while to read: a live config that changed meanwhile stops it, so none passes or fails on one it was not compared with (R11-P2-95).
    const current = await this.cutShort(canary);

    if (!current?.isRunning) {
      return current ?? canary;
    }

    const read = current.read(
      canaryReadingOf(
        runs,
        {
          aim: canary.plan.aim,
          margin: canary.plan.margin,
          harmMargin: canary.plan.harmMargin,
          alpha: canary.plan.alpha,
          ceiling: canary.plan.ceiling,
          final: canary.windowEndedBy(now),
        },
        patternFrom,
      ),
      now,
    );

    await this.canaries.save(read);
    return read;
  }

  // Decided again from what is stored when it changed meanwhile: it may have ended by itself, and is null once deleted.
  private cutShort(loaded: Canary): Promise<Canary | null> {
    return reviseCanary(this.canaries, this.clock, loaded, async (canary) => {
      const ending = canary.isRunning ? await this.endingOf(canary) : null;

      return ending ? canary.stop(ending, this.clock.now()) : canary;
    });
  }

  private async endingOf(canary: Canary): Promise<CanaryEnding | null> {
    const { lineId, stationId } = canary.station;
    const [pullRequest, settings, live] = await Promise.all([
      this.pullRequests.find(canary.pullRequestId),
      this.stations.settingsOf(lineId),
      this.configs.live(lineId, stationId),
    ]);

    return canaryCutShortBy({
      pullRequest: pullRequest?.current ?? null,
      canaryOn: settings?.enabled === true,
      liveUnchanged: canary.comparesWith(live?.fingerprint ?? null),
    });
  }

  private warned(error: unknown, canary: Canary): void {
    this.logger.warn(
      { err: error, canaryId: canary.id.value },
      'A canary could not be read. Spotlight tries again later.',
    );
  }

  private due(canary: Canary, now: Date): boolean {
    const readAt = canary.readAt?.getTime() ?? 0;

    // The first read after the window ends is its look at the fixed horizon.
    return (
      now.getTime() - readAt >= CANARY_READ_EVERY_MS ||
      (canary.windowEndedBy(now) && readAt < canary.plan.endsAt.getTime())
    );
  }

  private async runsOf(canary: Canary): Promise<{
    readonly runs: readonly CanaryRun[];
    readonly patternFrom: PatternSource | null;
  }> {
    const refs = await this.runs.of(canary.id);
    const settled = await this.settlements.of(refs.map((each) => each.runId));
    const pattern = await this.patternOf(
      canary,
      refs.map((ref) => ({
        ...ref,
        settled: settled.get(ref.runId)?.settled === true,
      })),
    );

    const runs = refs.map((ref) => {
      const outcome = settled.get(ref.runId);
      const cost = outcome?.cost ?? null;

      return {
        runId: ref.runId,
        arm: ref.arm,
        settled: outcome?.settled === true,
        sentBackOrHeld: outcome?.sentBackOrHeld ?? null,
        checkFailed: outcome?.checkFailed === true,
        pattern: pattern?.shown.get(ref.runId) ?? null,
        cost:
          cost !== null && cost.currency === canary.plan.currency
            ? cost.amount
            : null,
      };
    });
    const otherCurrency = refs.filter((ref) => {
      const cost = settled.get(ref.runId)?.cost;

      return (
        cost !== null &&
        cost !== undefined &&
        cost.currency !== canary.plan.currency
      );
    }).length;

    if (otherCurrency > 0) {
      this.logger.warn(
        {
          canaryId: canary.id.value,
          runs: otherCurrency,
          currency: canary.plan.currency,
        },
        'Runs of a canary cost in another currency than its ceiling, so they count toward neither arm’s spend',
      );
    }

    return { runs, patternFrom: pattern?.from ?? null };
  }

  // The pattern its search was asked for, read on each run, a variant run held to the live arm's; null for a search no pattern asked for.
  private async patternOf(
    canary: Canary,
    refs: readonly (CanaryRunRef & { readonly settled: boolean })[],
  ): Promise<CanaryPatternReading | null> {
    const search = await this.searches.find(canary.searchId);
    const askNames = search?.asks.map((each) => each.name.value) ?? [];

    return askNames.length === 0 || refs.length === 0
      ? null
      : this.patterns.read({
          workspaceId: canary.station.workspaceId.value,
          teamId: canary.station.teamId.value,
          askNames,
          runs: canaryPatternRunsOf(refs),
        });
  }
}
