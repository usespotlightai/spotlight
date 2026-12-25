import type {
  ForgottenMemoryResponseDto,
  LineResponseDto,
  MemoryResponseDto,
  TeamMemorySetResponseDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { perWorld } from '@/mocks/world';
import { GROWTH_ID, GROWTH_LINES } from '@/mocks/world/growth';
import { minutesAfter, runEnded } from '@/mocks/world/inbox-places';
import { PLATFORM_ID, PLATFORM_LINES } from '@/mocks/world/platform';
import { PAID_AT_MIGRATION } from '@/mocks/world/work-stories';

const DRAIN_MERGED = () => minutesAfter(runEnded('run_retries_2'), 20);

const TEAM_KEYS: Record<string, string> = {
  [PLATFORM_ID]: 'platform',
  [GROWTH_ID]: 'growth',
};

const LINES: Partial<Record<string, readonly LineResponseDto[]>> = {
  [PLATFORM_ID]: PLATFORM_LINES,
  [GROWTH_ID]: GROWTH_LINES,
};

const scopeOf = (key: string): MemoryResponseDto['scope'] => {
  const depth = key.split('/').length;

  return depth === 3 ? 'station' : depth === 2 ? 'line' : 'team';
};

const scopeKeysOf = (
  key: string,
): { line: string | null; station: string | null } => {
  const parts = key.split('/');

  return {
    line: parts.length > 1 ? (parts[0] ?? null) : null,
    station: parts.length > 2 ? (parts[1] ?? null) : null,
  };
};

const setIdOf = (teamId: string, key: string): string => {
  const { line, station } = scopeKeysOf(key);

  return ['set', TEAM_KEYS[teamId] ?? teamId, line, station]
    .filter(nonEmpty)
    .join('_');
};

const frontmatterOf = (repository: string | null, paths: readonly string[]) =>
  nonEmpty(repository)
    ? `---\nrepository: ${repository}\n${
        paths.length > 0
          ? `paths:\n${paths.map((path) => `  - ${path}`).join('\n')}\n`
          : ''
      }---\n`
    : '';

type SetSource = Pick<TeamMemorySetResponseDto, 'source' | 'writable'>;

const HANDBOOK = 'acme/handbook';

const SOURCES: Record<string, SetSource> = {
  set_platform: {
    source: { repository: HANDBOOK, path: 'memory/platform' },
    writable: true,
  },
  set_platform_delivery: {
    source: { repository: HANDBOOK, path: 'memory/platform/delivery' },
    writable: true,
  },
  set_platform_delivery_implementation: {
    source: {
      repository: HANDBOOK,
      path: 'memory/platform/delivery/implementation',
    },
    writable: true,
  },
  set_platform_incidents_investigate: { source: null, writable: false },
  set_growth: {
    source: { repository: HANDBOOK, path: 'memory/growth' },
    writable: true,
  },
  set_growth_experiments: {
    source: { repository: HANDBOOK, path: 'memory/growth/experiments' },
    writable: false,
  },
};

const sourceOf = (setId: string): SetSource =>
  SOURCES[setId] ?? { source: null, writable: false };

const nameOf = (key: string): string => key.split('/').at(-1) ?? key;

const fileOf = (
  setId: string,
  key: string,
): Pick<MemoryResponseDto, 'file' | 'writable'> => {
  const { source, writable } = sourceOf(setId);

  return source === null
    ? { file: null, writable: false }
    : {
        file: {
          repository: source.repository,
          path: `${source.path}/${nameOf(key)}.md`,
        },
        writable,
      };
};

type Seed = Pick<MemoryResponseDto, 'key' | 'body' | 'stoodFrom'> &
  Partial<Pick<MemoryResponseDto, 'repository' | 'paths' | 'runs'>>;

const memory =
  (teamId: string) =>
  ({ key, body, stoodFrom, repository = null, paths = [], runs = 0 }: Seed) =>
    ({
      revisionId: `revision_${key.replaceAll('/', '_')}`,
      setId: setIdOf(teamId, key),
      key,
      body,
      content: `${frontmatterOf(repository, paths)}${body}\n`,
      scope: scopeOf(key),
      repository,
      paths: [...paths],
      ...fileOf(setIdOf(teamId, key), key),
      stoodFrom,
      stoodUntil: null,
      runs,
    }) satisfies MemoryResponseDto;

const platform = memory(PLATFORM_ID);
const growth = memory(GROWTH_ID);

const PLATFORM_MEMORIES = (): MemoryResponseDto[] => [
  platform({
    key: 'drain-webhook-retries-first',
    body: 'Leave billing-retries alone while billing is being reconciled; drain webhook-retries first.',
    stoodFrom: DRAIN_MERGED(),
    runs: 2,
  }),
  platform({
    key: 'delivery/implementation/gone-is-permanent',
    repository: 'acme/worker',
    paths: ['src/retries/deliver.ts'],
    body: 'A 410 Gone from a webhook endpoint is permanent, so its deliveries are dropped rather than retried.',
    stoodFrom: DRAIN_MERGED(),
    runs: 1,
  }),
  platform({
    key: 'delivery/restart-staging-worker',
    repository: 'acme/worker',
    body: 'The staging queue worker must be restarted after every deploy, or it keeps the old retry limits.',
    stoodFrom: hoursAgo(5),
    runs: 3,
  }),
  platform({
    key: 'delivery/implementation/timestamp-precision',
    repository: 'acme/api',
    paths: ['src/db/timestamps.ts', PAID_AT_MIGRATION],
    body: 'pg 8.13 returns timestamptz values with microseconds; tests that compare paid_at as strings fail until the API cuts timestamps to milliseconds.',
    stoodFrom: hoursAgo(28),
    runs: 5,
  }),
  platform({
    key: 'delivery/small-pull-requests',
    body: 'Keep pull requests under 400 changed lines, and put database migrations in a pull request of their own.',
    stoodFrom: daysAgo(9),
    runs: 23,
  }),
  platform({
    key: 'incidents/investigate/clear-crash-dumps',
    repository: 'acme/infra',
    paths: ['terraform/workers/eu-west-1.tf'],
    body: 'Workers in eu-west-1 write core dumps to /var/crash; clear them before resizing a disk, or the resize fills up again within a day.',
    stoodFrom: hoursAgo(77),
    runs: 1,
  }),
  platform({
    key: 'delivery/implementation/search-through-trigram-index',
    repository: 'acme/api',
    paths: ['src/search/workspace-search.ts'],
    body: 'Searching task titles with ILIKE and a leading wildcard scans the whole table, 1.8 seconds on the largest workspace; search them through the trigram index instead.',
    stoodFrom: daysAgo(16),
    runs: 7,
  }),
  platform({
    key: 'branch-names',
    body: 'Name branches after the ticket number, as in spo-142-retry-backoff.',
    stoodFrom: daysAgo(12),
    runs: 31,
  }),
];

const GROWTH_MEMORIES = (): MemoryResponseDto[] => [
  growth({
    key: 'copy-voice',
    body: 'Write product copy in the second person, and keep button labels to two words.',
    stoodFrom: daysAgo(5),
    runs: 6,
  }),
  growth({
    key: 'experiments/pricing-annual-flag',
    repository: 'acme/web',
    paths: ['src/pricing/PlansPage.tsx'],
    body: 'The annual toggle stays behind the pricing_annual flag until finance signs off on the discount.',
    stoodFrom: hoursAgo(37),
    runs: 1,
  }),
  growth({
    key: 'experiments/posthog-key-on-previews',
    repository: 'acme/web',
    body: 'Preview deploys need NEXT_PUBLIC_POSTHOG_KEY set, or every experiment flag reads as off.',
    stoodFrom: daysAgo(2),
    runs: 4,
  }),
];

export const MEMORY_SEED: Partial<Record<string, () => MemoryResponseDto[]>> = {
  [PLATFORM_ID]: PLATFORM_MEMORIES,
  [GROWTH_ID]: GROWTH_MEMORIES,
};

export const teamMemories = perWorld(
  (kind): Partial<Record<string, MemoryResponseDto[]>> =>
    kind === 'empty'
      ? { [PLATFORM_ID]: [], [GROWTH_ID]: [] }
      : {
          [PLATFORM_ID]: PLATFORM_MEMORIES(),
          [GROWTH_ID]: GROWTH_MEMORIES(),
        },
);

export const seededMemory = (
  teamId: string,
  key: string,
): MemoryResponseDto => {
  const found = MEMORY_SEED[teamId]?.().find((each) => each.key === key);

  if (!found) {
    throw new Error(`No seeded memory ${key}`);
  }

  return found;
};

export const FORGOTTEN_SEED = (): Record<
  string,
  ForgottenMemoryResponseDto[]
> => ({
  [PLATFORM_ID]: [
    {
      revisionId: 'revision_delivery_flaky-checkout-test',
      key: 'delivery/flaky-checkout-test',
      body: 'The checkout end-to-end test flakes when the card iframe loads slowly; rerun it once before calling it broken.',
      reason:
        'The card iframe is mocked in CI now, so a failure there is real.',
      at: daysAgo(6),
    },
  ],
  [GROWTH_ID]: [
    {
      revisionId: 'revision_experiments_referral-copy',
      key: 'experiments/referral-copy',
      body: 'Invite emails carry no referral link while the referral programme is paused.',
      reason: 'The referral programme is back on.',
      at: daysAgo(12),
    },
  ],
});

export type MemoryPlace = {
  readonly lineId: string | null;
  readonly stationId: string | null;
};

export const placeOfMemory = (
  teamId: string,
  memory: Pick<MemoryResponseDto, 'key'>,
): MemoryPlace => {
  const keys = scopeKeysOf(memory.key);
  const line = LINES[teamId]?.find((each) => each.key === keys.line);
  const station = line?.stations.find((each) => each.key === keys.station);

  return { lineId: line?.id ?? null, stationId: station?.id ?? null };
};

export const teamMemorySets = perWorld(
  (kind) =>
    (teamId: string): TeamMemorySetResponseDto[] => {
      const memories = kind === 'empty' ? [] : (MEMORY_SEED[teamId]?.() ?? []);

      return [...new Set(memories.map((each) => each.setId))].map((setId) => ({
        setId,
        ...scopeKeysOf(
          memories.find((each) => each.setId === setId)?.key ?? '',
        ),
        ...sourceOf(setId),
        warnings: [],
      }));
    },
);
