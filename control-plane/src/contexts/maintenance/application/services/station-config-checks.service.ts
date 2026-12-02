import type { FixChangesPort } from '@maintenance/application/ports/fix-changes.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { StationRunsPort } from '@maintenance/application/ports/station-runs.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  CONFIG_BEFORE_FIX_WITHIN_MS,
  CONFIG_FIX_RUNS,
  changesStationConfig,
  type StationConfigRead,
} from '@maintenance/domain/services/config-fix';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';

/** Reads what a config fix needs: the files its pull requests changed, against the line's Terraform, and the agent fingerprints of the station's runs around its merge. */
export class StationConfigChecks {
  constructor(
    private readonly lines: LinesPort,
    private readonly changes: FixChangesPort,
    private readonly runs: StationRunsPort,
    private readonly logger: LoggerPort,
  ) {}

  // Whether the merged pull requests of a pattern's fix changed files of the line's station config. When GitHub does not answer, it counts as no: the fix still merges, and Spotlight only does not check its config.
  async changesConfig(
    pattern: Pattern,
    merged: readonly string[],
  ): Promise<boolean> {
    const line = await this.lines.line(pattern.lineId);

    if (!line?.source || merged.length === 0) {
      return false;
    }

    try {
      const files = (
        await Promise.all(
          merged.map((each) =>
            this.changes.changedIn(pattern.workspaceId, each),
          ),
        )
      ).flat();

      return changesStationConfig(line.source, files);
    } catch (error) {
      this.logger.warn(
        { err: error, patternId: pattern.id.value },
        'Not checking the config of a merged fix, because GitHub did not send its files',
      );
      return false;
    }
  }

  async read(
    pattern: Pattern,
    mergedAt: Date,
    now: Date,
  ): Promise<StationConfigRead> {
    const place = {
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      stationId: pattern.searchedStation,
    };
    const before = firstOf(
      await this.runs.between(place, {
        after: new Date(mergedAt.getTime() - CONFIG_BEFORE_FIX_WITHIN_MS),
        until: mergedAt,
        count: 1,
      }),
    );
    const since = await this.runs.between(place, {
      after: mergedAt,
      until: now,
      count: CONFIG_FIX_RUNS,
    });

    if ((before?.agentFingerprint ?? null) === null) {
      this.logger.info(
        { patternId: pattern.id.value },
        'Not checking the config of a merged fix, because no run of the station in the 30 days before the merge shows its config',
      );
    }

    return {
      before: before?.agentFingerprint ?? null,
      since: since.map((each) => ({
        beganAt: each.beganAt,
        fingerprint: each.agentFingerprint,
      })),
    };
  }
}
