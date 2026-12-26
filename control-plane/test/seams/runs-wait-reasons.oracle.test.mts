// Why a queued run waits, whatever the hosts of the workspace report.
//
//   one host online that cannot start the run's image             // → no online host can start it
//   the same, and a host of a trust that is offline               // → the same
//   the same, and a host of a trust that can start it             // → a host pulls the run
//   one host online whose image does not have the run's harness   // → no online host has the harness
//   no pool or host fits; the disabled platform pool could        // → the platform pool is off
//   a run with a secret; the operator does not allow the platform pool secrets  // → the platform pool is not allowed
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import { FullPools } from '@runners/application/services/full-pools';
import { RunnerPools } from '@runners/application/services/runner-pools.service';
import { UnreadyImages } from '@runners/application/services/unready-images';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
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
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import type { ReportedImage } from '@runners/domain/value-objects/host-image.vo';
import { waitReasonFor } from '@runs/domain/services/pool-choice';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const DEFAULT = 'spotlight-runner:local';
const OTHER = 'ghcr.io/acme/runner:next';

const HARNESS = 'claude-code';

// Whether a host can start an image, and with what harness in it: the one of the run, only another one, or none. Unreported: it says nothing of the image, as before it has looked at it.
type Starts =
  | 'with the harness'
  | 'with another harness'
  | 'with no harness'
  | 'fails'
  | 'unreported';

interface HostKind {
  readonly online: boolean;
  readonly byDefault: Starts;
  readonly other: Starts;
}

const STARTS: readonly Starts[] = ['with the harness', 'fails', 'unreported'];

const STARTS_LACKING: readonly Starts[] = [
  ...STARTS,
  'with another harness',
  'with no harness',
];

const kindsOf = (starts: readonly Starts[]): readonly HostKind[] => [
  ...starts.flatMap((byDefault) =>
    starts.map((other) => ({ online: true, byDefault, other })),
  ),
  // An offline host says the same of both images.
  ...starts
    .filter((each) => each !== 'unreported')
    .map((each) => ({ online: false, byDefault: each, other: each })),
];

const SOURCES = ['pool', 'trust'] as const;

interface Placed extends HostKind {
  readonly through: (typeof SOURCES)[number];
}

const placedOf = (starts: readonly Starts[]): readonly Placed[] =>
  SOURCES.flatMap((through) =>
    kindsOf(starts).map((kind) => ({ ...kind, through })),
  );

// Up to that many of these hosts. Two histories never differ only in the order of the hosts.
const hostsUpTo = (
  most: number,
  placed: readonly Placed[],
  from = 0,
): (readonly Placed[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...placed
          .slice(from)
          .flatMap((host, at) =>
            hostsUpTo(most - 1, placed, from + at).map((rest) => [
              host,
              ...rest,
            ]),
          ),
      ];

const PUSH = ['no push pool', 'the platform pool', 'a full push pool'] as const;

// The platform pool with an egress, with and without the permission of the operator for secrets.
const PLATFORM_WITH_EGRESS = [
  'the platform pool with egress, allowed secrets',
  'the platform pool with egress, not allowed secrets',
] as const;

const WANTS = ['no image', 'the default image', 'the other image'] as const;

// The platform pool that the operator disabled, with no permission for secrets: whether it has the labels of the run, runs any image or only one that no run here names, names an egress, and whether the deployment sets its provisioner.
interface Off {
  readonly labels: boolean;
  readonly anyImage: boolean;
  readonly egress: boolean;
  readonly set: boolean;
}

const EITHER = [true, false] as const;

const OFFS: readonly Off[] = EITHER.flatMap((labels) =>
  EITHER.flatMap((anyImage) =>
    EITHER.flatMap((egress) =>
      EITHER.map((set) => ({ labels, anyImage, egress, set })),
    ),
  ),
);

interface History {
  readonly hosts: readonly Placed[];
  // Whether the pull pool and the trust have the labels of the run.
  readonly hostsFit: boolean;
  readonly push: (typeof PUSH | typeof PLATFORM_WITH_EGRESS)[number];
  readonly off: Off | null;
  readonly wants: (typeof WANTS)[number];
  // The run has a secret that egress injects. The full push pool names no egress, and neither does the platform pool where the history does not say so.
  readonly secret: boolean;
}

const PLAIN = { hostsFit: true, off: null, secret: false } as const;

const lacksIt = (starts: Starts): boolean => !STARTS.includes(starts);

const TWO_HOSTS = [
  ...hostsUpTo(2, placedOf(STARTS)),
  ...hostsUpTo(2, placedOf(STARTS_LACKING)).filter((hosts) =>
    hosts.some((host) => lacksIt(host.byDefault) || lacksIt(host.other)),
  ),
];

const THREE_HOSTS = hostsUpTo(3, placedOf(STARTS)).filter(
  (hosts) => hosts.length === 3,
);

const WITHOUT_PLATFORM = ['no push pool', 'a full push pool'] as const;

const ONLINE: Placed = {
  online: true,
  byDefault: 'with the harness',
  other: 'with the harness',
  through: 'pool',
};

const HISTORIES: readonly History[] = WANTS.flatMap((wants) => [
  ...[...TWO_HOSTS, ...THREE_HOSTS].map((hosts) => ({
    ...PLAIN,
    hosts,
    push: PUSH[0],
    wants,
  })),
  ...TWO_HOSTS.flatMap((hosts) =>
    PUSH.slice(1).map((push) => ({ ...PLAIN, hosts, push, wants })),
  ),
  // The disabled platform pool next to hosts that fit the run.
  ...hostsUpTo(1, placedOf(STARTS_LACKING)).flatMap((hosts) =>
    WITHOUT_PLATFORM.map((push) => ({
      ...PLAIN,
      hosts,
      push,
      off: OFFS[0],
      wants,
    })),
  ),
  // No host fits the run.
  ...EITHER.flatMap((secret) =>
    [[], [ONLINE]].flatMap((hosts) => [
      ...[...PUSH, ...PLATFORM_WITH_EGRESS].map((push) => ({
        hosts,
        hostsFit: false,
        push,
        off: null,
        wants,
        secret,
      })),
      ...WITHOUT_PLATFORM.flatMap((push) =>
        OFFS.map((off) => ({
          hosts,
          hostsFit: false,
          push,
          off,
          wants,
          secret,
        })),
      ),
    ]),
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

const canStart = (starts: Starts): boolean =>
  starts !== 'fails' && starts !== 'unreported';

// A host can take work once an image that it can start has a harness.
const canWork = (host: HostKind): boolean =>
  [host.byDefault, host.other].some(
    (starts) => canStart(starts) && starts !== 'with no harness',
  );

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

  if (wanted.includes('fails') && !wanted.some(canStart)) {
    return {
      ...because('image-unavailable'),
      image: wants === 'the other image' ? OTHER : DEFAULT,
    };
  }

  if (wanted.some(canStart) && !wanted.includes('with the harness')) {
    return because('harness-unavailable');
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
    (host) => host.byDefault === 'unreported' && canStart(host.other),
  );

  return because(
    wants === 'no image' && nobodyHasADefault
      ? 'no-default-image'
      : 'hosts-pull',
  );
};

const offCouldTake = ({ off, wants, secret }: History): boolean =>
  off !== null &&
  off.set &&
  off.labels &&
  (off.anyImage || wants === 'no image') &&
  (off.egress || !secret);

const expectedOf = (history: History): Wait => {
  if (!history.hostsFit) {
    if (
      history.push === 'the platform pool with egress, allowed secrets' ||
      (history.push !== 'no push pool' && !history.secret)
    ) {
      return because('no-pool-has-room');
    }

    if (history.push === 'the platform pool with egress, not allowed secrets') {
      return because('platform-pool-not-allowed');
    }

    return because(
      offCouldTake(history) ? 'platform-pool-disabled' : 'no-pool-matches',
    );
  }

  const wait = hostsWaitOf(history);

  return history.push === 'a full push pool' && wait.reason !== 'hosts-pull'
    ? because('no-pool-has-room')
    : wait;
};

const INSTALLED: Readonly<
  Record<Exclude<Starts, 'unreported'>, readonly string[]>
> = {
  'with the harness': ['codex', HARNESS],
  'with another harness': ['codex'],
  'with no harness': [],
  fails: [],
};

const reported = (
  image: string,
  isDefault: boolean,
  starts: Starts,
): readonly ReportedImage[] =>
  starts === 'unreported'
    ? []
    : [
        {
          image,
          isDefault,
          harnesses: INSTALLED[starts].map((id) => ({ id, models: [] })),
          ...(starts === 'fails'
            ? { unavailableReason: 'Image can’t be pulled.' }
            : {}),
        },
      ];

const LABELS = ['gpu'];

const throughOf = (labels: string[]) => ({
  pool: aPullPool({ id: PoolId.of('pool_pull'), labels }),
  trust: aTrust({ labels }),
});

const FITTING = throughOf(LABELS);
const UNFIT = throughOf(['arm']);

const disabledPoolOf = (off: Off): RunnerPool =>
  aPlatformPool({
    disabled: true,
    labels: off.labels ? LABELS : ['arm'],
    egress: off.egress ? EgressReference.platform() : null,
  });

const PUSH_POOLS = {
  'no push pool': [],
  'the platform pool': [aPlatformPool({ labels: LABELS })],
  'a full push pool': [aPushPool({ labels: LABELS })],
  'the platform pool with egress, allowed secrets': [
    aPlatformPool({
      labels: LABELS,
      egress: EgressReference.platform(),
      allows: { allowsSecrets: true },
    }),
  ],
  'the platform pool with egress, not allowed secrets': [
    aPlatformPool({
      labels: LABELS,
      egress: EgressReference.platform(),
      allows: { allowsSecrets: false },
    }),
  ],
};

const waitOf = async ({
  hosts,
  hostsFit,
  push,
  off,
  wants,
  secret,
}: History): Promise<Wait> => {
  const through = hostsFit ? FITTING : UNFIT;
  const { pools, ...others } = await new RunnerPools(
    partial<RunnerPoolRepository>({
      inWorkspaces: async () => [
        through.pool,
        ...PUSH_POOLS[push],
        ...(off ? [disabledPoolOf(off)] : []),
      ],
    }),
    partial<RunnerTrustRepository>({
      inWorkspaces: async () => [through.trust],
    }),
    partial<RunnerRepository>({}),
    partial<SandboxPlacementsPort>({}),
    { authenticate: async () => null },
    {
      platformEgressSet: true,
      platformPoolSet: off?.set ?? true,
      platformImages:
        off && !off.anyImage
          ? [RunnerImage.of('ghcr.io/acme/elsewhere:1')]
          : null,
    },
    storedHosts(
      ...hosts.map((host, at) =>
        aNamedHost(nameOf(at), {
          through: through[host.through],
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
    new UnreadyImages(),
  ).offersIn([WorkspaceId.of('ws_1')]);

  const image = {
    'no image': null,
    'the default image': RunnerImage.of(DEFAULT),
    'the other image': RunnerImage.of(OTHER),
  }[wants];
  const wait = waitReasonFor(
    RunnerPlacement.of(LABELS).in(image),
    {
      ...others,
      pools: pools.map((each) => ({ ...each, pool: PoolId.of(each.poolId) })),
    },
    {
      secrets: secret,
      egress: secret,
      reviewWork: false,
      harness: HarnessId.of(HARNESS),
    },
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

oracleProperty({
  id: 'runs-wait-reasons',
  law: {
    statement:
      'When a full push pool of the workspace fits a queued run that hosts of the workspace fit too, the run waits for room in that pool, unless a host can pull it. Without such a pool, the run says what keeps the hosts from it. It does not matter which pull pool or trust each host is of. When an online host reports that it cannot start the image of the run, and no online host can, the run waits for that image; a run that names no image takes the default image of a host. Otherwise, when online hosts can start that image and none of them has the harness of the run in it, it waits for a host that has it; the harnesses of other images do not count. Otherwise, when no online host can start any image that has a harness, it waits for the offline hosts that could, whichever harness that is, by name and since Spotlight last heard from one. Otherwise, when it names no image, and each online host can start an image but reports no default image, it waits for a default image. In every other case a host pulls it, also next to a full push pool. The platform pool changes nothing while a host fits the run. When no host fits it, the run waits for room in the pools that do. When none does, and only the permission of the operator for secrets keeps the run from the platform pool, it says that the operator does not allow it. When none does, and the operator disabled the platform pool that has the labels, the image and the egress that the run needs, it says that this pool is off, whether or not that pool may use secrets; it does not while the deployment sets no platform provisioner. In every other case no pool matches.',
    authority:
      "pool-choice.spec.ts: 'names the image when no online host of any host offer that fits the work can start it (R11-P2-54)', 'names no image while one host offer that fits the work can start it', 'names the image also next to hosts that are offline or have not looked at it yet', 'gives the same reason whether the hosts share one offer or have one each', 'says so, also next to hosts that are offline', 'says so when no online host that can start the named image has the harness in it', 'looks at the harnesses of the image the run names, not at those of another image', 'says so when no default image that is ready has the harness', 'says so also when the online host has no harness at all, and that the hosts are offline when none is online', 'still says the hosts are offline when none of them takes work now', 'says hosts pull the work while one host offer that fits it reports in' and 'says the pools are full when a pool of its own fits the work and no online host can take it', 'says the operator does not allow the platform pool the work when only that keeps it off', 'says so when only that pool could take the work, also when the operator allows it no such work' and 'still says no pool matches when that pool lacks the labels, the image or the egress of the work'. run.ts of the web: 'No online host can start this run's image'.",
    limits:
      'One pull pool and one trust, both with the labels of the run, or neither. At most one host next to a disabled platform pool, or when no host fits the run. At most three hosts, two next to a push pool or when an image that starts lacks the harness of the run. An offline host says the same of both images. The run carries a secret, one that egress injects, only when no host fits it, and only then does a platform pool that is on name an egress. The platform pool that is on takes every image, and has the labels of the run. No history has a working copy that a pool keeps elsewhere.',
  },
  owns: [
    'src/contexts/runs/domain/services/pool-choice.ts#waitReasonFor',
    'src/contexts/runners/application/services/runner-pools.service.ts#RunnerPools.offersIn',
    'src/contexts/runners/domain/services/unstartable-images.ts#of',
    'src/contexts/runners/domain/services/startable-images.ts#of',
    'src/contexts/runners/domain/services/host-outages.ts#quietOf',
    'src/contexts/runners/domain/value-objects/host-report.vo.ts#HostReport.defaultImage',
    'src/contexts/runners/domain/value-objects/host-image.vo.ts#HostImage.harnessIds',
  ],
  histories: HISTORIES,
  label: ({ hosts, hostsFit, push, off, wants, secret }) =>
    `${wants}${secret ? ' and a secret' : ''}, ${push}${off ? `, the platform pool disabled${off.labels ? '' : ', without the labels'}${off.anyImage ? '' : ', for another image'}${off.egress ? '' : ', without egress'}${off.set ? '' : ', with no provisioner'}` : ''}${hostsFit ? '' : ', hosts that do not fit'}: ${
      hosts
        .map(
          (host) =>
            `${host.online ? 'online' : 'offline'} of the ${host.through} (default ${host.byDefault}, other ${host.other})`,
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
    {
      name: 'it says a host pulls the run while none has its harness',
      law: 'why the run waits',
      history: {
        enumerated:
          'no image, no push pool: online of the pool (default with another harness, other unreported)',
      },
      corrupt: saying('wait', because('hosts-pull')),
    },
    {
      name: 'it says that no pool matches while the disabled platform pool could take the run',
      law: 'why the run waits',
      history: {
        enumerated:
          'no image, no push pool, the platform pool disabled, hosts that do not fit: no host',
      },
      corrupt: saying('wait', because('no-pool-matches')),
    },
  ],
});
