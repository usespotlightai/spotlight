import type {
  ChangedFile,
  ConfigSource,
} from '@maintenance/domain/value-objects/config-source';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';

/** How long the runs of a station may keep the config they had before a config fix merged. A run that begins after that on the old config shows that the fix did not change the station. */
export const CONFIG_FIX_TAKES_EFFECT_WITHIN_MS = 3 * DAY_MS;

/** How far back from the merge Spotlight looks for the config that the station had before the fix. */
export const CONFIG_BEFORE_FIX_WITHIN_MS = 30 * DAY_MS;

/** How many runs since the merge Spotlight reads to find one on a new config. */
export const CONFIG_FIX_RUNS = 50;

const TERRAFORM_FILE = /\.tf$/;

const folderOf = (path: string): string => {
  const end = path.lastIndexOf('/');

  return end < 0 ? '' : path.slice(0, end + 1);
};

// A fix changes the station config when it changes a file in the folder of the line's Terraform, in the repository of that Terraform: a skill, a prompt or the Terraform itself. With the Terraform at the root of its repository, only a Terraform file counts, so that a fix of the code does not.
export const changesStationConfig = (
  source: ConfigSource | null,
  files: readonly ChangedFile[],
): boolean => {
  if (!source) {
    return false;
  }

  const folder = folderOf(source.path);

  return files.some(
    (each) =>
      sameRepositoryName(each.repository, source.repository) &&
      (folder === ''
        ? TERRAFORM_FILE.test(each.path)
        : each.path.startsWith(folder)),
  );
};

/** A run of the station since a config fix merged: when it began, and the agent fingerprint of its config. */
interface StationConfigRun {
  readonly beganAt: Date;
  readonly fingerprint: string | null;
}

/** The agent fingerprints of the runs of a station around a config fix: the last one before the fix merged, and the runs since. */
export interface StationConfigRead {
  readonly before: string | null;
  readonly since: readonly StationConfigRun[];
}

/**
 * What the runs show of a config fix.
 * - changed: a run since the merge used another config.
 * - unknown: no run before the merge has a config to compare with.
 * - waiting: no run used another config yet, and no run that began once the time was up shows the config.
 * - unchanged: a run that began once the time was up still uses the config from before the merge. A run soon after the merge can come before a person applies the change, so it does not count; a quiet station waits until it runs again.
 */
export type ConfigFixOutcome = 'changed' | 'unknown' | 'waiting' | 'unchanged';

export const configFixOutcomeOf = (
  mergedAt: Date,
  read: StationConfigRead,
): ConfigFixOutcome => {
  const { before, since } = read;

  if (before === null) {
    return 'unknown';
  }

  if (
    since.some(
      (each) => each.fingerprint !== null && each.fingerprint !== before,
    )
  ) {
    return 'changed';
  }

  const due = mergedAt.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS;

  return since.some(
    (each) => each.fingerprint === before && each.beganAt.getTime() >= due,
  )
    ? 'unchanged'
    : 'waiting';
};
