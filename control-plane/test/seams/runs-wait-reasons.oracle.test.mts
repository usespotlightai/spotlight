// Why a queued run waits, whatever the hosts of the workspace report.
//
//   one host online that cannot start the run's image             // → no online host can start it
//   the same, and a host of a trust that is offline               // → the same
//   the same, and a host of a trust that can start it             // → a host pulls the run
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import { FullPools } from '@runners/application/services/full-pools';
import { RunnerPools } from '@runners/application/services/runner-pools.service';
import {
  aPlatformPool,
  aPullPool,
  aPushPool,
  aTrust,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import {
  aNamedHost,
  minutesAfter,
} from '@runners/domain/services/host-outages.fake-spec';
import type { ReportedImage } from '@runners/domain/value-objects/host-image.vo';
import { waitReasonFor } from '@runs/domain/services/pool-choice';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const DEFAULT = 'spotlight-runner:local';
const OTHER = 'ghcr.io/acme/runner:next';

// Whether a host can start an image. Null: it does not report the image, as before it has looked at it.
type Starts = boolean | null;

interface HostKind {
  readonly online: boolean;
  readonly byDefault: Starts;
  readonly other: Starts;
}

const STARTS: readonly Starts[] = [true, false, null];

const KINDS: readonly HostKind[] = [
  ...STARTS.flatMap((byDefault) =>
    STARTS.map((other) => ({ online: true, byDefault, other })),
  ),
  { online: false, byDefault: true, other: true },
  { online: false, byDefault: false, other: false },
];

const SOURCES = ['pool', 'trust'] as const;

interface Placed extends HostKind {
  readonly through: (typeof SOURCES)[number];
}

const PLACED: readonly Placed[] = SOURCES.flatMap((through) =>
  KINDS.map((kind) => ({ ...kind, through })),
);

// Up to that many hosts. Two histories never differ only in the order of the hosts.
const hostsUpTo = (most: number, from = 0): (readonly Placed[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...PLACED.slice(from).flatMap((host, at) =>
          hostsUpTo(most - 1, from + at).map((rest) => [host, ...rest]),
        ),
      ];

const PUSH = ['no push pool', 'the platform pool', 'a full push pool'] as const;

const WANTS = ['no image', 'the default image', 'the other image'] as const;

interface History {
  readonly hosts: readonly Placed[];
  readonly push: (typeof PUSH)[number];
  readonly wants: (typeof WANTS)[number];
}

const HISTORIES: readonly History[] = WANTS.flatMap((wants) => [
  ...hostsUpTo(3).map((hosts) => ({ hosts, push: PUSH[0], wants })),
  ...hostsUpTo(2).flatMap((hosts) =>
    PUSH.slice(1).map((push) => ({ hosts, push, wants })),
  ),
]);

interface Wait {
  readonly reason: string;
  readonly image: string | null;
  // The offline hosts it names, and the minute Spotlight last heard from one of them.
  readonly offline: {
    readonly hosts: readonly string[];
    readonly heard: number | null;
  } | null;
}

const NOW = 30;

const nameOf = (at: number): string => `host-${at + 1}`;

// An offline host was last heard from at the minute of its place in the list.
const heardOf = (host: Placed, at: number): number => (host.online ? NOW : at);

const canWork = (host: HostKind): boolean =>
  host.byDefault === true || host.other === true;

const because = (reason: string): Wait => ({
  reason,
  image: null,
  offline: null,
});

const hostsWaitOf = ({ hosts, wants }: History): Wait => {
  const online = hosts.filter((host) => host.online);
  const wanted = online.map((host) =>
    wants === 'the other image' ? host.other : host.byDefault,
  );

  if (wanted.includes(false) && !wanted.includes(true)) {
    return {
      ...because('image-unavailable'),
      image: wants === 'the other image' ? OTHER : DEFAULT,
    };
  }

  if (!online.some(canWork)) {
    const down = hosts.flatMap((host, at) =>
      canWork(host) ? [{ name: nameOf(at), heard: heardOf(host, at) }] : [],
    );

    return {
      ...because('hosts-offline'),
      offline: {
        hosts: down.map((each) => each.name),
        heard:
          down.length > 0 ? Math.max(...down.map((each) => each.heard)) : null,
      },
    };
  }

  const nobodyHasADefault = online.every(
    (host) => host.byDefault === null && canWork(host),
  );

  return because(
    wants === 'no image' && nobodyHasADefault
      ? 'no-default-image'
      : 'hosts-pull',
  );
};

const expectedOf = (history: History): Wait => {
  const wait = hostsWaitOf(history);

  return history.push === 'a full push pool' && wait.reason !== 'hosts-pull'
    ? because('no-pool-has-room')
    : wait;
};

const reported = (
  image: string,
  isDefault: boolean,
  starts: Starts,
): readonly ReportedImage[] =>
  starts === null
    ? []
    : [
        {
          image,
          isDefault,
          harnesses: starts ? [{ id: 'claude-code', models: [] }] : [],
          ...(starts ? {} : { unavailableReason: 'Image can’t be pulled.' }),
        },
      ];

const LABELS = ['gpu'];

const THROUGH = {
  pool: aPullPool({ id: PoolId.of('pool_pull'), labels: LABELS }),
  trust: aTrust({ labels: LABELS }),
};

const PUSH_POOLS = {
  'no push pool': [],
  'the platform pool': [aPlatformPool({ labels: LABELS })],
  'a full push pool': [aPushPool({ labels: LABELS })],
};

const waitOf = async ({ hosts, push, wants }: History): Promise<Wait> => {
  const { pools, hostOffers } = await new RunnerPools(
    partial<RunnerPoolRepository>({
      inWorkspaces: async () => [THROUGH.pool, ...PUSH_POOLS[push]],
    }),
    partial<RunnerTrustRepository>({
      inWorkspaces: async () => [THROUGH.trust],
    }),
    partial<RunnerRepository>({}),
    partial<SandboxPlacementsPort>({}),
    { authenticate: async () => null },
    { platformEgressSet: true, platformPoolSet: true, platformImages: null },
    storedHosts(
      ...hosts.map((host, at) =>
        aNamedHost(nameOf(at), {
          through: THROUGH[host.through],
          lastAt: heardOf(host, at),
          images: [
            ...reported(DEFAULT, true, host.byDefault),
            ...reported(OTHER, false, host.other),
          ],
        }),
      ),
    ).hosts,
    { now: () => minutesAfter(NOW), sleep: async () => {} },
    new FullPools(),
  ).offersIn([WorkspaceId.of('ws_1')]);

  const image = {
    'no image': null,
    'the default image': RunnerImage.of(DEFAULT),
    'the other image': RunnerImage.of(OTHER),
  }[wants];
  const wait = waitReasonFor(
    RunnerPlacement.of(LABELS).in(image),
    pools.map((each) => ({ ...each, pool: PoolId.of(each.poolId) })),
    hostOffers,
    { secrets: false, reviewWork: false },
  );

  return {
    reason: wait.reason,
    image: wait.image?.value ?? null,
    offline: wait.quiet && {
      hosts: wait.quiet.hosts,
      heard:
        wait.quiet.since &&
        (wait.quiet.since.getTime() - minutesAfter(0).getTime()) / 60_000,
    },
  };
};

const said = (starts: Starts): string =>
  starts === null ? 'unreported' : starts ? 'starts' : 'fails';

oracleProperty({
  id: 'runs-wait-reasons',
  law: {
    statement:
      'When a full push pool of the workspace fits a queued run that hosts of the workspace fit too, the run waits for room in that pool, unless a host can pull it. Without such a pool, the run says what keeps the hosts from it. It does not matter which pull pool or trust each host is of. When an online host reports that it cannot start the image of the run, and no online host can, the run waits for that image; a run that names no image takes the default image of a host. Otherwise, when no online host can start any image, it waits for the offline hosts that could, by name and since Spotlight last heard from one. Otherwise, when it names no image, and each online host can start an image but reports no default image, it waits for a default image. In every other case a host pulls it, also next to a full push pool. The platform pool changes nothing.',
    authority:
      "pool-choice.spec.ts: 'names the image when no online host of any host offer that fits the work can start it (R11-P2-54)', 'names no image while one host offer that fits the work can start it', 'names the image also next to hosts that are offline or have not looked at it yet', 'gives the same reason whether the hosts share one offer or have one each', 'says so, also next to hosts that are offline', 'still says the hosts are offline when none of them takes work now', 'says hosts pull the work while one host offer that fits it reports in' and 'says the pools are full when a pool of its own fits the work and no online host can take it'. run.ts of the web: 'No online host can start this run's image'.",
    limits:
      'One pull pool and one trust, both with the labels of the run. At most three hosts, two next to a push pool. The run carries no secret, and every image that a host can start has the same harness: the reason does not look at the harness of the run.',
  },
  owns: [
    'src/contexts/runs/domain/services/pool-choice.ts#waitReasonFor',
    'src/contexts/runners/application/services/runner-pools.service.ts#RunnerPools.offersIn',
    'src/contexts/runners/domain/services/unstartable-images.ts#UnstartableImages.of',
    'src/contexts/runners/domain/services/startable-images.ts#StartableImages.of',
    'src/contexts/runners/domain/services/host-outages.ts#HostOutages.quietOf',
    'src/contexts/runners/domain/value-objects/host-report.vo.ts#HostReport.defaultImage',
  ],
  histories: HISTORIES,
  label: ({ hosts, push, wants }) =>
    `${wants}, ${push}: ${
      hosts
        .map(
          (host) =>
            `${host.online ? 'online' : 'offline'} of the ${host.through} (default ${said(host.byDefault)}, other ${said(host.other)})`,
        )
        .join('; ') || 'no host'
    }`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('wait', await waitOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'wait',
      'why the run waits',
      seen(observations, 'wait'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it says a host pulls the run while there is none',
      law: 'why the run waits',
      history: { enumerated: 0 },
      corrupt: saying('wait', because('hosts-pull')),
    },
  ],
});
