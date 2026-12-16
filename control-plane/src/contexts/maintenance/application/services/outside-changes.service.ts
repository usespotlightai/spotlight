import type { LinesPort } from '@maintenance/application/ports/lines.port';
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
import { CONFIG_BEFORE_FIX_WITHIN_MS } from '@maintenance/domain/services/config-fix';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

const SWEEP_EVERY_MS = 60 * 60 * 1000;

// A station pattern its station's live config changed for from outside its own search, after its evidence, settles on that outside change instead of searching (R11-P2-82).
export class OutsideChanges implements PendingJobsPort {
  readonly name = 'Pattern outside changes';

  #sweptAt: Date | null = null;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly lines: LinesPort,
    private readonly live: StationLiveConfigsPort,
    private readonly runs: StationRunsPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  // A change Spotlight did not hear as it happened is caught at the next sweep.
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
    const taking = (await this.patterns.ofLine(lineId, 'skip')).filter(
      (each) => each.takesOutsideChange,
    );
    const lives = new Map<string, StationLiveConfig | null>();

    for (const pattern of taking) {
      const stationId = pattern.searchedStation;

      if (!lives.has(stationId.value)) {
        lives.set(
          stationId.value,
          await this.live.liveConfig(lineId, stationId),
        );
      }

      const live = lives.get(stationId.value) ?? null;
      const change = live && (await this.changeOf(pattern, live));

      if (change && pattern.outsideChangeLive(change) !== pattern) {
        await this.followed(pattern, change);
      }
    }
  }

  // The live config as an outside change of the pattern: based on the config of the station's last run before its evidence, which says what the evidence ran on. Without such a run Spotlight cannot tell that the config changed.
  private async changeOf(
    pattern: Pattern,
    live: StationLiveConfig,
  ): Promise<PatternOutsideChange | null> {
    const seenAt = pattern.lastSeenAt;
    const evidence = firstOf(
      await this.runs.between(
        {
          workspaceId: pattern.workspaceId,
          teamId: pattern.teamId,
          stationId: pattern.searchedStation,
        },
        {
          after: new Date(seenAt.getTime() - CONFIG_BEFORE_FIX_WITHIN_MS),
          until: seenAt,
          count: 1,
        },
      ),
    );
    const basedOn = evidence?.fingerprint;

    if (!nonEmpty(basedOn)) {
      return null;
    }

    return {
      fingerprint: live.fingerprint,
      basedOn,
      liveSince: live.change?.liveSince ?? this.clock.now(),
      pullRequest: live.change?.pullRequest ?? null,
      searchId: live.change?.searchId ?? null,
    };
  }

  // A pattern a person or a search changed meanwhile is read again; one that no longer takes the change is left.
  private async followed(
    pattern: Pattern,
    change: PatternOutsideChange,
  ): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        const current = await this.patterns.find(pattern.id);
        const next = current?.outsideChangeLive(change);

        if (current && next && next !== current) {
          await this.patterns.save(next);
        }
      });
    } catch (error) {
      if (!(error instanceof PatternVersionConflictError)) {
        throw error;
      }
    }
  }
}
