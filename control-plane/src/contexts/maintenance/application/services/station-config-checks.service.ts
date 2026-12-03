import type { ConfigAppliesPort } from '@maintenance/application/ports/config-applies.port';
import type { FixChangesPort } from '@maintenance/application/ports/fix-changes.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { RunConfigsPort } from '@maintenance/application/ports/run-configs.port';
import type {
  StationRun,
  StationRunsPort,
} from '@maintenance/application/ports/station-runs.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  CONFIG_BEFORE_FIX_WITHIN_MS,
  CONFIG_FIX_RUNS,
  type ConfigChange,
  configChangeOf,
  stationConfigFilesOf,
  type StationConfigOfRun,
  type StationConfigRead,
} from '@maintenance/domain/services/config-fix';
import type { RunConfig } from '@maintenance/domain/value-objects/run-config';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const configOfRun = (
  run: StationRun,
  configs: ReadonlyMap<string, RunConfig>,
): StationConfigOfRun => ({
  agentFingerprint: run.agentFingerprint,
  config:
    run.fingerprint === null ? null : (configs.get(run.fingerprint) ?? null),
});

/** Reads what a config fix needs: the files its pull requests changed, against the line's Terraform, and the configs of the station's runs around its merge. */
export class StationConfigChecks {
  constructor(
    private readonly lines: LinesPort,
    private readonly changes: FixChangesPort,
    private readonly runs: StationRunsPort,
    private readonly configs: RunConfigsPort,
    private readonly applies: ConfigAppliesPort,
    private readonly logger: LoggerPort,
  ) {}

  // The files of the line's station config that the merged pull requests of a pattern's fix changed. When GitHub does not answer, it throws so that the caller asks again, until it gives up: the files then count as none, so the fix still merges, and Spotlight does not check its config.
  async configFilesOf(
    pattern: Pattern,
    merged: readonly string[],
    givingUp: boolean,
  ): Promise<readonly string[]> {
    const line = await this.lines.line(pattern.lineId);

    if (!line?.source || merged.length === 0) {
      return [];
    }

    try {
      const files = (
        await Promise.all(
          merged.map((each) =>
            this.changes.changedIn(pattern.workspaceId, each),
          ),
        )
      ).flat();

      return stationConfigFilesOf(line.source, files);
    } catch (error) {
      if (!givingUp) {
        throw error;
      }

      this.logger.warn(
        { err: error, patternId: pattern.id.value },
        'Never checking the config of a merged fix, because GitHub did not send its files after retries',
      );
      return [];
    }
  }

  // When a commit of the line's config was first applied to the pattern's station within the time its task was open: a fix made by hand rather than by a pull request.
  appliedBetween(
    pattern: Pattern,
    openedAt: Date,
    completedAt: Date,
  ): Promise<Date | null> {
    return this.applies.firstAppliedAt(
      pattern.searchedStation,
      openedAt,
      completedAt,
    );
  }

  // Whether the pattern's station got another config after `since`: the first apply of a commit of the line's config, or else what the runs show against the run before `since`.
  async changedSince(
    pattern: Pattern,
    since: Date,
    now: Date,
  ): Promise<ConfigChange> {
    const applied = await this.applies.firstAppliedAt(
      pattern.searchedStation,
      since,
      now,
    );

    if (applied) {
      return { kind: 'changed', at: applied };
    }

    const place = {
      workspaceId: pattern.workspaceId,
      teamId: pattern.teamId,
      stationId: pattern.searchedStation,
    };
    const before = firstOf(
      await this.runs.between(place, {
        after: new Date(since.getTime() - CONFIG_BEFORE_FIX_WITHIN_MS),
        until: since,
        count: 1,
      }),
    );
    const after = await this.runs.between(place, {
      after: since,
      until: now,
      count: CONFIG_FIX_RUNS,
    });

    return configChangeOf(
      before ?? null,
      after,
      after.length >= CONFIG_FIX_RUNS,
    );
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
    const fingerprints = [
      ...new Set(
        [before, ...since].flatMap((each) =>
          nonEmpty(each?.fingerprint) ? [each.fingerprint] : [],
        ),
      ),
    ];
    const configs =
      fingerprints.length > 0
        ? await this.configs.configsOf(fingerprints)
        : new Map<string, RunConfig>();

    if ((before?.agentFingerprint ?? null) === null) {
      this.logger.info(
        { patternId: pattern.id.value },
        'Not checking the config of a merged fix, because no run of the station in the 30 days before the merge shows its config',
      );
    }

    return {
      before: before ? configOfRun(before, configs) : null,
      since: since.map((each) => ({
        beganAt: each.beganAt,
        ...configOfRun(each, configs),
      })),
    };
  }
}
