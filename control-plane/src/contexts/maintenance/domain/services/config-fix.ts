import type {
  ChangedFile,
  ConfigSource,
} from '@maintenance/domain/value-objects/config-source';
import type {
  ConfigFixPart,
  RunConfig,
} from '@maintenance/domain/value-objects/run-config';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';

/** How long the runs of a station may keep the config they had before a config fix merged. A run that begins after that on the old config shows that the fix did not change the station. */
export const CONFIG_FIX_TAKES_EFFECT_WITHIN_MS = 3 * DAY_MS;

/** How far back from the merge Spotlight looks for the config that the station had before the fix. */
export const CONFIG_BEFORE_FIX_WITHIN_MS = 30 * DAY_MS;

/** How many runs since the merge Spotlight reads to find one on a new config. */
export const CONFIG_FIX_RUNS = 50;

/** How many runs of a station Spotlight reads back to find when its config changed. */
export const CONFIG_CHANGE_RUNS = 500;

const TERRAFORM_FILE = /\.tf$/;

const textOrder = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const folderOf = (path: string): string => {
  const end = path.lastIndexOf('/');

  return end < 0 ? '' : path.slice(0, end + 1);
};

// The files of a merged fix that feed the line's station config, by their path in the folder of the line's Terraform, in the repository of that Terraform: a skill, a prompt or the Terraform itself. With the Terraform at the root of its repository, only a Terraform file counts, so that a fix of the code does not. None when the fix did not change the station config.
export const stationConfigFilesOf = (
  source: ConfigSource | null,
  files: readonly ChangedFile[],
): readonly string[] => {
  if (!source) {
    return [];
  }

  const folder = folderOf(source.path);
  const inFolder = files.flatMap((each) =>
    sameRepositoryName(each.repository, source.repository) &&
    (folder === ''
      ? TERRAFORM_FILE.test(each.path)
      : each.path.startsWith(folder))
      ? [each.path.slice(folder.length)]
      : [],
  );

  return [...new Set(inFolder)].sort(textOrder);
};

const partKey = (part: ConfigFixPart): string =>
  part.kind === 'skill' ? `skill:${part.key}` : part.kind;

// The skill whose folder has the file: the deepest folder of its path named as a skill of the station.
const skillOfFile = (
  path: string,
  skills: ReadonlySet<string>,
): string | null =>
  path
    .split('/')
    .slice(0, -1)
    .reverse()
    .find((each) => skills.has(each)) ?? null;

// The files a station reads as its prompt, usually with file().
const PROMPT_FILE = /\.(md|txt)$/;

// The folder that holds a team's skills, by convention.
const SKILLS_FOLDER = 'skills';

// The parts one file can feed, or null when Spotlight cannot tell which.
const partsOfFile = (
  path: string,
  keys: ReadonlySet<string>,
): readonly ConfigFixPart[] | null => {
  if (TERRAFORM_FILE.test(path)) {
    return [
      { kind: 'settings' },
      { kind: 'prompt' },
      ...[...keys].map((key) => ({ kind: 'skill' as const, key })),
    ];
  }

  const skill = skillOfFile(path, keys);

  if (skill !== null) {
    return [{ kind: 'skill', key: skill }];
  }

  return PROMPT_FILE.test(path) && !path.split('/').includes(SKILLS_FOLDER)
    ? [{ kind: 'prompt' }]
    : null;
};

const sortedParts = (
  parts: readonly ConfigFixPart[],
): readonly ConfigFixPart[] => {
  const unique = new Map(parts.map((one) => [partKey(one), one]));

  return [...unique.values()].sort((a, b) => textOrder(partKey(a), partKey(b)));
};

const feedKey = (feed: readonly ConfigFixPart[]): string =>
  feed.map(partKey).join(',');

/**
 * What the files of a config fix feed, given the keys of the skills the station enables: for each file, the parts it can change, of which the runs must show at least one changed.
 * - A file in a folder named as one of those skills feeds that skill.
 * - A Terraform file feeds what the Terraform sets, the prompt and every skill, since it can hold the text of each itself.
 * - A Markdown or text file outside the skills folder feeds the prompt.
 * Null when a file could feed any part, such as variables for the Terraform or a skill whose folder is not named as its key: the fix is then compared by the whole config, so that a change that did reach the runs is not read as missing.
 */
export const configFixFeedsOf = (
  files: readonly string[],
  skills: Iterable<string>,
): readonly (readonly ConfigFixPart[])[] | null => {
  const keys = new Set(skills);
  const each = files.map((path) => partsOfFile(path, keys));

  if (each.some((parts) => parts === null)) {
    return null;
  }

  const feeds = each.flatMap((one) => (one ? [sortedParts(one)] : []));
  const unique = new Map(feeds.map((one) => [feedKey(one), one]));

  return [...unique.values()].sort((a, b) => textOrder(feedKey(a), feedKey(b)));
};

/** The config a run used: the agent fingerprint of its whole station config, and its parts when Spotlight still has them. */
export interface StationConfigOfRun {
  readonly agentFingerprint: string | null;
  readonly config: RunConfig | null;
}

/** A run of the station since a config fix merged, and when it began. */
interface StationConfigRun extends StationConfigOfRun {
  readonly beganAt: Date;
}

/** The configs of the runs of a station around a config fix: the last one before the fix merged, and the runs since. */
export interface StationConfigRead {
  readonly before: StationConfigOfRun | null;
  readonly since: readonly StationConfigRun[];
}

/** A config fix to check: when it merged, and the files of the station config it changed. Files are null for a fix recorded before Spotlight kept them. */
export interface CheckedConfigFix {
  readonly mergedAt: Date;
  readonly files: readonly string[] | null;
}

/**
 * What the runs show of a config fix.
 * - changed: a run since the merge used another config.
 * - unknown: no run before the merge has a config to compare with.
 * - waiting: no run used another config yet, and no run that began once the time was up shows the config.
 * - unchanged: a run that began once the time was up still uses the config from before the merge. A run soon after the merge can come before a person applies the change, so it does not count; a quiet station waits until it runs again. parts are the parts of the config the fix changed and the runs still use from before it, or null when the fix was compared by the whole config.
 */
export type ConfigFixOutcome =
  | { readonly kind: 'changed' | 'unknown' | 'waiting' }
  | {
      readonly kind: 'unchanged';
      readonly parts: readonly ConfigFixPart[] | null;
    };

const valueOf = (config: RunConfig, part: ConfigFixPart): unknown => {
  switch (part.kind) {
    case 'prompt':
      return config.prompt;
    case 'settings':
      return [
        config.settings,
        config.skills.map((each) => each.key).sort(textOrder),
      ];
    case 'skill':
      return config.skills.find((each) => each.key === part.key)?.hash ?? null;
  }
};

// The key of one feed of a fix in a run's config, so that a change to another part (another skill, a model, a tool) does not read as the fix. A fix without its files has one feed, the whole agent fingerprint, as before Spotlight kept them.
type FeedKey = (run: StationConfigOfRun) => string | null;

const keysOf = (
  feeds: readonly (readonly ConfigFixPart[])[] | null,
): readonly FeedKey[] =>
  feeds === null
    ? [(run) => run.agentFingerprint]
    : feeds.map(
        (feed) =>
          ({ config }) =>
            config
              ? JSON.stringify(feed.map((each) => valueOf(config, each)))
              : null,
      );

const skillsOf = (read: StationConfigRead): string[] =>
  [read.before, ...read.since].flatMap(
    (each) => each?.config?.skills.map((skill) => skill.key) ?? [],
  );

// Each feed is compared on its own: the fix took effect once a run since the merge shows each of them changed, and a feed no run changed names the parts the runs still use from before it.
export const configFixOutcomeOf = (
  fix: CheckedConfigFix,
  read: StationConfigRead,
): ConfigFixOutcome => {
  const feeds =
    fix.files === null || fix.files.length === 0
      ? null
      : configFixFeedsOf(fix.files, skillsOf(read));
  const keys = keysOf(feeds);
  const before = keys.map((keyOf) => (read.before ? keyOf(read.before) : null));

  if (before.some((each) => each === null)) {
    return { kind: 'unknown' };
  }

  const since = read.since.map((each) => ({
    beganAt: each.beganAt,
    known: keys.every((keyOf) => keyOf(each) !== null),
    moved: keys.map((keyOf, at) => {
      const key = keyOf(each);

      return key !== null && key !== before[at];
    }),
  }));
  const unmoved = keys.flatMap((_, at) =>
    since.some((each) => each.moved[at]) ? [] : [at],
  );

  if (unmoved.length === 0) {
    return { kind: 'changed' };
  }

  const due = fix.mergedAt.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS;

  return since.some((each) => each.known && each.beganAt.getTime() >= due)
    ? {
        kind: 'unchanged',
        parts:
          feeds === null
            ? null
            : sortedParts(unmoved.flatMap((at) => feeds[at] ?? [])),
      }
    : { kind: 'waiting' };
};

/** A run of a station, and the agent fingerprint of the config it used. */
interface FingerprintedRun {
  readonly beganAt: Date;
  readonly agentFingerprint: string | null;
}

/**
 * Whether the runs of a station show another config since a moment.
 * - changed: just before the first run on another config than the run before the moment, so that run reads as one since the change.
 * - unchanged: the runs keep that config, so a change made now must show in the runs from here on.
 * - unknown: no run before shows a config, or the first run on another one may lie before the runs read.
 */
export type ConfigChange =
  | { readonly kind: 'changed'; readonly at: Date }
  | { readonly kind: 'unchanged' | 'unknown' };

// since: the latest runs since the moment; full when there may be earlier ones that were not read.
export const configChangeOf = (
  before: FingerprintedRun | null,
  since: readonly FingerprintedRun[],
  full: boolean,
): ConfigChange => {
  const was = before?.agentFingerprint ?? null;

  if (was === null) {
    return { kind: 'unknown' };
  }

  const changed = since
    .filter(
      (each) => each.agentFingerprint !== null && each.agentFingerprint !== was,
    )
    .map((each) => each.beganAt.getTime());

  if (changed.length === 0) {
    return { kind: 'unchanged' };
  }

  const first = Math.min(...changed);

  return full && !since.some((each) => each.beganAt.getTime() < first)
    ? { kind: 'unknown' }
    : { kind: 'changed', at: new Date(first - 1) };
};

/**
 * When a hand fix to the station config was applied, for its took-effect check, from the changes since the pattern was last seen and since it was first seen in its current evidence.
 * - A change since it was last seen is the fix.
 * - None since then, but one while it was still being seen: a correction can come after the change about a run before it, or the change did not fix it. Spotlight cannot tell, so null: it watches the pattern without checking the config.
 * - No change at all: the fix is not in the runs yet, so it is dated now, and the runs from here on must show it.
 * - Null whenever the runs cannot tell.
 */
export const handFixAppliedAt = (
  sinceLastSeen: ConfigChange,
  sinceFirstSeen: ConfigChange,
  now: Date,
): Date | null => {
  if (sinceLastSeen.kind === 'changed') {
    return sinceLastSeen.at;
  }

  return sinceLastSeen.kind === 'unchanged' &&
    sinceFirstSeen.kind === 'unchanged'
    ? now
    : null;
};
