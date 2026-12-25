import type {
  CredentialSourceResponseDto,
  HostHarnessResponseDto,
  HostResponseDto,
  IdleSandboxResponseDto,
  LeasedRunResponseDto,
  LiveRunnerResponseDto,
  PlatformPoolSourceResponseDto,
  RunnerActivityResponseDto,
  RunnerFleetResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { runPath } from '@/lib/run';
import { settingsPath } from '@/lib/settings';
import { since } from '@/lib/since';
import type { TooltipNote } from '@/lib/tooltip-note';

export type LeasedRun = LeasedRunResponseDto;

export type ActiveRunner = LiveRunnerResponseDto & {
  readonly currentRun: LeasedRun | null;
};

export type IdleSandbox = IdleSandboxResponseDto & {
  readonly lastRun: LeasedRun | null;
};

export type Host = Omit<HostResponseDto, 'idleSandboxes'> & {
  readonly runners: readonly ActiveRunner[];
  readonly idleSandboxes: readonly IdleSandbox[];
};

export type PushPool = {
  readonly source: CredentialSourceResponseDto;
  readonly runners: readonly ActiveRunner[];
};

export type Fleet = {
  readonly hosts: readonly Host[];
  readonly pools: readonly PushPool[];
  readonly readyToRun: boolean;
};

export const poolKeyOf = (source: CredentialSourceResponseDto): string =>
  `${source.kind}:${source.key ?? ''}`;

export const withActivity = (
  fleet: RunnerFleetResponseDto,
  activity: RunnerActivityResponseDto,
): Fleet => {
  const runners: ActiveRunner[] = fleet.runners.map((runner) => ({
    ...runner,
    currentRun:
      activity.runners.find((each) => each.runnerId === runner.id)
        ?.currentRun ?? null,
  }));
  const lastRunOf = (workingCopyKey: string | null): LeasedRun | null =>
    activity.workingCopies.find(
      (each) => each.workingCopyKey === workingCopyKey,
    )?.lastRun ?? null;
  const unhosted = runners.filter((runner) => runner.hostId === null);
  const pools = [
    ...new Set(unhosted.map((runner) => poolKeyOf(runner.source))),
  ];

  return {
    hosts: fleet.hosts.map((host) => ({
      ...host,
      runners: runners.filter((runner) => runner.hostId === host.id),
      idleSandboxes: host.idleSandboxes.map((sandbox) => ({
        ...sandbox,
        lastRun: lastRunOf(sandbox.workingCopyKey),
      })),
    })),
    pools: pools.flatMap((key) => {
      const pooled = unhosted.filter(
        (runner) => poolKeyOf(runner.source) === key,
      );
      const first = pooled.at(0);

      return first !== undefined
        ? [{ source: first.source, runners: pooled }]
        : [];
    }),
    readyToRun: fleet.readyToRun,
  };
};

export const imageShortName = (image: string): string =>
  image.slice(image.lastIndexOf('/') + 1);

export const runnersPath = (slug: string): string =>
  `${settingsPath(slug)}/runners`;

export const addHostPath = (slug: string): string => `${runnersPath(slug)}/new`;

export const installCommand = (): string =>
  `sh -c 'printf "Pool token: "; stty -echo; read -r SPOTLIGHT_POOL_TOKEN; stty echo; echo; export SPOTLIGHT_POOL_TOKEN; curl -fsSL ${window.location.origin}/api/install.sh | sh'`;

export const onlineCount = (fleet: Fleet): number =>
  fleet.hosts.filter((host) => host.online).length;

export const hostStatus = (host: Host): string => {
  if (!host.online) {
    return t('runners.runner.offline');
  }

  return host.runners.length > 0
    ? t('runners.runner.runningRunners', { runners: host.runners.length })
    : t('runners.runner.idle');
};

export const hostSlots = (host: Host): string | null =>
  host.online
    ? t('runners.runner.slotsTakenOfCapacity', {
        slotsTaken: host.slotsTaken,
        capacity: host.capacity,
      })
    : null;

export const hostSlotsTip = (host: Host): TooltipNote => {
  const warm = host.idleSandboxes.filter(isWarm).length;

  return {
    rows: [
      [t('runners.runner.runs'), String(host.runners.length)],
      [t('runners.runner.warmSandboxes'), String(warm)],
      [
        t('runners.runner.idleSandboxes'),
        String(host.idleSandboxes.length - warm),
      ],
      [t('runners.runner.free'), String(host.slotsOffered)],
    ],
  };
};

export const sourceLabel = (source: CredentialSourceResponseDto): string => {
  if (source.key === null) {
    return source.kind === 'pool'
      ? t('runners.runner.poolDeleted')
      : t('runners.runner.trustDeleted');
  }

  return source.kind === 'pool'
    ? t('runners.runner.poolNamed', { key: source.key })
    : t('runners.runner.trustNamed', { key: source.key });
};

export const heartbeatAt = (host: Host): string =>
  host.online
    ? t('runners.runner.onlineSinceOnlineSince', {
        onlineSince: since(host.onlineSince),
      })
    : t('runners.runner.lastHeartbeatLastHeartbeatAt', {
        lastHeartbeatAt: since(host.lastHeartbeatAt),
      });

export type NamedHarness = {
  readonly id: string;
  readonly name: string;
  readonly version?: string | null;
};

const nameOf = (
  id: string,
  harnesses: readonly NamedHarness[] | undefined,
): string => harnesses?.find((harness) => harness.id === id)?.name ?? id;

export const harnessesOf = (
  ids: readonly string[],
  harnesses: readonly NamedHarness[] | undefined,
): NamedHarness[] => ids.map((id) => ({ id, name: nameOf(id, harnesses) }));

const namedHarnesses = (
  reported: readonly HostHarnessResponseDto[],
  harnesses: readonly NamedHarness[] | undefined,
): NamedHarness[] =>
  reported.map((each) => ({
    id: each.id,
    name: nameOf(each.id, harnesses),
    version: each.version,
  }));

export const imageHarnesses = (
  host: Host,
  image: string | null,
  harnesses: readonly NamedHarness[] | undefined,
): NamedHarness[] =>
  namedHarnesses(
    host.images.find((each) => each.image === image)?.harnesses ?? [],
    harnesses,
  );

export const servedBy = (
  host: Host,
  harnesses: readonly NamedHarness[] | undefined,
): NamedHarness[] =>
  namedHarnesses(
    host.images
      .filter((image) => !nonEmpty(image.unavailableReason))
      .flatMap((image) => image.harnesses)
      .filter(
        (each, at, all) =>
          all.findIndex((other) => other.id === each.id) === at,
      ),
    harnesses,
  );

export const poolHarnesses = (
  pool: PushPool,
  harnesses: readonly NamedHarness[] | undefined,
): NamedHarness[] =>
  harnessesOf(
    [...new Set(pool.runners.flatMap((runner) => runner.harnesses))],
    harnesses,
  );

export const RUNNER_FILTERS = [
  { id: 'all', label: t('runners.runner.all') },
  { id: 'running', label: t('runners.runner.running') },
  { id: 'idle', label: t('runners.runner.idle') },
  { id: 'offline', label: t('runners.runner.offline') },
] as const;

export type RunnerFilter = (typeof RUNNER_FILTERS)[number]['id'];

export const FALLBACK_RUNNER_FILTER: RunnerFilter = 'all';

export const asRunnerFilter = (raw: string): RunnerFilter =>
  RUNNER_FILTERS.find((filter) => filter.id === raw)?.id ??
  FALLBACK_RUNNER_FILTER;

export const hostInFilter = (filter: RunnerFilter, host: Host): boolean => {
  switch (filter) {
    case 'all':
      return true;
    case 'running':
      return host.online && host.runners.length > 0;
    case 'idle':
      return host.online && host.runners.length === 0;
    case 'offline':
      return !host.online;
  }
};

export const poolInFilter = (filter: RunnerFilter, pool: PushPool): boolean =>
  filter === 'all' ||
  (filter === 'running' &&
    pool.runners.some((runner) => runner.currentRun !== null));

export const poolName = (source: CredentialSourceResponseDto): string =>
  source.key ?? t('runners.runner.deleted');

export const PUSH_POOL = t('runners.runner.pushPool');

export const PLATFORM_POOL = t('runners.runner.spotlightPool');

export const PLATFORM_POOL_WITH_EGRESS = t(
  'runners.runner.spotlightPoolWithEgress',
);

const PLATFORM_POOL_TIP = t('runners.runner.spotlightAddsThisPoolTo');

export const SPOTLIGHT_EGRESS_TIP = t('runners.runner.theRunsOfThisPool');

const THROUGH_SPOTLIGHT_EGRESS = t('runners.runner.throughSpotlightEgress');

const NO_SECRETS_TIP = t('runners.runner.takesNoSecrets');

const NO_PROVISIONER_TIP = t('runners.runner.noPlatformProvisioner');

export const platformPoolTip = (
  platform: PlatformPoolSourceResponseDto,
): string => {
  if (!platform.hasProvisioner) {
    return NO_PROVISIONER_TIP;
  }

  return [
    PLATFORM_POOL_TIP,
    ...(platform.allowsSecrets
      ? platform.egress
        ? [SPOTLIGHT_EGRESS_TIP]
        : []
      : [
          ...(platform.egress ? [THROUGH_SPOTLIGHT_EGRESS] : []),
          NO_SECRETS_TIP,
        ]),
  ].join(' ');
};

export const poolStatus = (pool: PushPool): string => {
  const running = pool.runners.filter(
    (runner) => runner.currentRun !== null,
  ).length;

  return running > 0
    ? t('runners.runner.runningRunning', { running })
    : t('runners.runner.starting');
};

export const runnerStatus = (runner: ActiveRunner): string => {
  return runner.currentRun
    ? t('runners.runner.running')
    : t('runners.runner.starting');
};

export const hiddenRunTip = (run: LeasedRun): string => run.hiddenReason ?? '';

const UNNAMED_RUN = t('runners.runner.aRun');

export const formatRun = (run: LeasedRun | null): string =>
  run === null
    ? t('runners.runner.noRunYet')
    : (run.title ?? run.hiddenReason ?? UNNAMED_RUN);

export const hiddenFromViewer = (run: LeasedRun | null): boolean =>
  run !== null && run.hiddenReason !== null;

export const leasedRunPath = (
  slug: string,
  run: LeasedRun | null,
): string | null =>
  run?.link ? runPath(slug, run.link.teamId, run.link.runId) : null;

export const isWarm = (sandbox: IdleSandbox): boolean =>
  sandbox.warmLineId !== null;

export type SandboxRow = {
  readonly id: string;
  readonly sandboxes: readonly [IdleSandbox, ...IdleSandbox[]];
};

export type HostChild =
  | { readonly kind: 'run'; readonly runner: ActiveRunner }
  | { readonly kind: 'sandboxes'; readonly row: SandboxRow };

const STOPPING = 4;

const rankOf = (child: HostChild): number => {
  if (child.kind === 'run') {
    return child.runner.currentRun ? 0 : 1;
  }

  const [first] = child.row.sandboxes;

  if (first.status === 'draining') {
    return STOPPING;
  }

  return isWarm(first) ? 3 : 2;
};

const WARM_STATUS_ORDER: readonly IdleSandbox['status'][] = [
  'starting',
  'ready',
  'draining',
];

const warmRows = (warm: readonly IdleSandbox[]): SandboxRow[] => {
  const lines = [...new Set(warm.map((each) => each.warmLineId))];
  const groups = new Map<string, [IdleSandbox, ...IdleSandbox[]]>();

  for (const sandbox of warm) {
    const key = [
      sandbox.warmLineId,
      sandbox.baseName,
      sandbox.status,
      sandbox.image,
    ].join('\n');
    const group = groups.get(key);

    if (group) {
      group.push(sandbox);
    } else {
      groups.set(key, [sandbox]);
    }
  }

  const byLineThenStatus = (one: SandboxRow, other: SandboxRow): number => {
    const [a] = one.sandboxes;
    const [b] = other.sandboxes;

    return (
      lines.indexOf(a.warmLineId) - lines.indexOf(b.warmLineId) ||
      WARM_STATUS_ORDER.indexOf(a.status) - WARM_STATUS_ORDER.indexOf(b.status)
    );
  };

  return [...groups.values()]
    .map((sandboxes) => ({ id: sandboxes[0].id, sandboxes }))
    .sort(byLineThenStatus);
};

export const hostChildren = (host: Host): HostChild[] =>
  [
    ...host.runners.map((runner): HostChild => ({ kind: 'run', runner })),
    ...host.idleSandboxes
      .filter((each) => !isWarm(each))
      .map((sandbox): HostChild => ({
        kind: 'sandboxes',
        row: { id: sandbox.id, sandboxes: [sandbox] },
      })),
    ...warmRows(host.idleSandboxes.filter(isWarm)).map((row): HostChild => ({
      kind: 'sandboxes',
      row,
    })),
  ].sort((one, other) => rankOf(one) - rankOf(other));

const oldestOf = (row: SandboxRow): IdleSandbox =>
  row.sandboxes.reduce((oldest, each) =>
    each.startedAt < oldest.startedAt ? each : oldest,
  );

export const warmSandboxLabel = (
  count: number,
  lineName: string | undefined,
): string =>
  nonEmpty(lineName)
    ? t('runners.runner.warmSandboxesForLine', { count, lineName })
    : t('runners.runner.warmSandboxesCounted', { count });

export const baseBuildLabel = (
  baseName: string,
  lineName: string | undefined,
): string =>
  nonEmpty(lineName)
    ? t('runners.runner.buildsBaseNameOfLineName', { baseName, lineName })
    : t('runners.runner.buildsBaseName', { baseName });

export const idleSandboxLabel = (sandbox: IdleSandbox): string =>
  sandbox.lastRun
    ? formatRun(sandbox.lastRun)
    : t('runners.runner.idleSandbox');

const SANDBOX_STATUSES: Record<
  IdleSandbox['status'],
  { warm: string; task: string }
> = {
  starting: {
    warm: t('runners.runner.starting'),
    task: t('runners.runner.starting'),
  },
  ready: { warm: t('runners.runner.ready'), task: t('runners.runner.idle') },
  draining: {
    warm: t('runners.runner.stopping'),
    task: t('runners.runner.stopping'),
  },
};

export const sandboxStatus = (sandbox: IdleSandbox): string => {
  if (sandbox.baseName !== null && sandbox.status !== 'draining') {
    return t('runners.runner.building');
  }

  return SANDBOX_STATUSES[sandbox.status][isWarm(sandbox) ? 'warm' : 'task'];
};

export const sandboxStatusTip = (
  sandbox: IdleSandbox,
  lineName: string | undefined,
): string | null => {
  if (sandbox.status === 'draining') {
    return t('runners.runner.spotlightStopsThisSandboxIts');
  }

  if (sandbox.baseName !== null) {
    return t('runners.runner.sandboxBuildsBaseBaseNameIt', {
      baseName: sandbox.baseName,
    });
  }

  if (sandbox.status !== 'ready') {
    return null;
  }

  if (!isWarm(sandbox)) {
    return t('runners.runner.sandboxHoldsThisTasksWorkspace');
  }

  return nonEmpty(lineName)
    ? t('runners.runner.sandboxHasTheRepositoriesOfTheLine', { lineName })
    : t('runners.runner.sandboxHasTheRepositoriesOfThisLine');
};

export const sandboxActivity = (row: SandboxRow): string => {
  const [first] = row.sandboxes;

  return isWarm(first)
    ? t('runners.runner.startedStartedAt', {
        startedAt: since(oldestOf(row).startedAt),
      })
    : t('runners.runner.idleSinceIdleSince', {
        idleSince: since(first.idleSince),
      });
};

export const NONE_IN_FILTER: Record<Exclude<RunnerFilter, 'all'>, string> = {
  running: t('runners.runner.noRunsInProgress'),
  idle: t('runners.runner.noIdleHosts'),
  offline: t('runners.runner.allHostsAreOnline'),
};

export const connectedIn = (
  fleet: Fleet | undefined,
  pool: string,
): Host | undefined =>
  fleet?.hosts.find(
    (host) =>
      host.online && host.source.kind === 'pool' && host.source.key === pool,
  );

const SUGGESTED_POOL = 'self-hosted';

export const suggestedPoolName = (taken: readonly string[]): string => {
  const names = new Set(taken);
  if (!names.has(SUGGESTED_POOL)) {
    return SUGGESTED_POOL;
  }
  let n = 2;
  while (names.has(`${SUGGESTED_POOL}-${n}`)) {
    n += 1;
  }
  return `${SUGGESTED_POOL}-${n}`;
};
