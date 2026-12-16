import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type {
  StationLiveConfig,
  StationLiveConfigsPort,
} from '@maintenance/application/ports/station-live-configs.port';
import type { StationRunsPort } from '@maintenance/application/ports/station-runs.port';
import type {
  Pattern,
  PatternOutsideChange,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  CHANGE_VERDICT_WINDOW_MS,
  type ChangeVerdict,
  earlyChangeVerdictOf,
  earlyWindowsOf,
} from '@maintenance/domain/services/config-change-verdict';
import { CONFIG_BEFORE_FIX_WITHIN_MS } from '@maintenance/domain/services/config-fix';
import { firstRunOn } from '@maintenance/domain/services/outside-change';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

const SWEEP_EVERY_MS = 60 * 60 * 1000;

const RUNS_READ_FOR_LIVE_SINCE = 200;

// A station pattern whose station's run config changed from outside its own searches, after its evidence, has its search wait until the runs on the change measure it, for a week at most (R11-P2-82).
export class OutsideChanges implements PendingJobsPort {
  readonly name = 'Pattern outside changes';

  #sweptAt: Date | null = null;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly lines: LinesPort,
    private readonly live: StationLiveConfigsPort,
    private readonly runs: StationRunsPort,
    private readonly runCounts: RunCountsPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  // A change Spotlight did not hear as it happened, and the end of a wait, are caught at the next sweep.
  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#sweptAt &&
      now.getTime() - this.#sweptAt.getTime() < SWEEP_EVERY_MS
    ) {
      return;
    }

    this.#sweptAt = now;

    for (const line of await this.lines.all()) {
      try {
        await this.lineChanged(line.id);
      } catch (error) {
        this.logger.warn(
          { err: error, lineId: line.id.value },
          'Not following the outside changes of a line; Spotlight tries again at its next sweep',
        );
      }
    }
  }

  async lineChanged(lineId: LineId): Promise<void> {
    const following = (await this.patterns.ofLine(lineId, 'skip')).filter(
      (each) => each.takesOutsideChange || each.waitsOnOutsideChange,
    );
    const lives = new Map<string, StationLiveConfig | null>();

    for (const pattern of following) {
      const stationId = pattern.searchedStation;

      if (!lives.has(stationId.value)) {
        lives.set(
          stationId.value,
          await this.live.liveConfig(lineId, stationId),
        );
      }

      const next = await this.followed(
        pattern,
        lives.get(stationId.value) ?? null,
      );

      if (next !== pattern) {
        await this.saved(next);
      }
    }
  }

  private async followed(
    pattern: Pattern,
    live: StationLiveConfig | null,
  ): Promise<Pattern> {
    const now = this.clock.now();

    if (pattern.waitsOnOutsideChange) {
      const measured = pattern.outsideChangeMeasured(
        await this.verdictOf(pattern, now),
        now,
      );

      return measured.outsideChangeFollowed(live?.runFingerprint ?? null, now);
    }

    const change = live && (await this.changeOf(pattern, live, now));

    return change
      ? pattern.outsideChangeLive(change, live.searchedBy, now)
      : pattern;
  }

  // The live run config as an outside change of the pattern: based on the run config of the station's last run before its evidence, which says what the evidence ran on. Without such a run Spotlight cannot tell that the run config changed.
  private async changeOf(
    pattern: Pattern,
    live: StationLiveConfig,
    now: Date,
  ): Promise<Omit<PatternOutsideChange, 'until'> | null> {
    const seenAt = pattern.lastSeenAt;
    const place = {
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      stationId: pattern.searchedStation,
    };
    const evidence = firstOf(
      await this.runs.between(place, {
        after: new Date(seenAt.getTime() - CONFIG_BEFORE_FIX_WITHIN_MS),
        until: seenAt,
        count: 1,
      }),
    );
    const basedOn = evidence?.agentFingerprint;

    if (!nonEmpty(basedOn) || basedOn === live.runFingerprint) {
      return null;
    }

    const byPullRequest = live.change?.liveSince ?? null;
    const liveSince =
      byPullRequest ??
      firstRunOn(
        await this.runs.between(place, {
          after: seenAt,
          until: now,
          count: RUNS_READ_FOR_LIVE_SINCE,
        }),
        live.runFingerprint,
      ) ??
      now;

    return {
      fingerprint: live.runFingerprint,
      basedOn,
      liveSince,
      pullRequest: live.change?.pullRequest ?? null,
      searchId: live.change?.searchId ?? null,
    };
  }

  // A corrections pattern's corrections per run before the change and since, by the early test of its search's change; null for a usage pattern, which its detector measures on the runs since.
  private async verdictOf(
    pattern: Pattern,
    now: Date,
  ): Promise<ChangeVerdict | null> {
    const since = pattern.outsideFix?.liveSince;

    if (!since || pattern.evidence.source !== 'corrections') {
      return null;
    }

    const before = pattern.recurrencesBetween(
      new Date(since.getTime() - CHANGE_VERDICT_WINDOW_MS),
      since,
    );
    const after = pattern.recurrencesBetween(since, now);

    if (before === null || after === null) {
      return null;
    }

    const [beforeRuns, settledRuns, reachingRuns] =
      await this.runCounts.atStation(
        pattern.searchedStation,
        earlyWindowsOf(since, now),
      );

    return earlyChangeVerdictOf(
      { count: before, runs: beforeRuns ?? 0 },
      {
        count: after,
        settledRuns: settledRuns ?? 0,
        reachingRuns: reachingRuns ?? 0,
      },
      since,
      now,
    );
  }

  // A pattern a person or a search changed meanwhile is left as they left it.
  private async saved(next: Pattern): Promise<void> {
    try {
      await this.transaction.inTransaction(() => this.patterns.save(next));
    } catch (error) {
      if (!(error instanceof PatternVersionConflictError)) {
        throw error;
      }
    }
  }
}
