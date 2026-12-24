// When Spotlight tells the admins that the hosts of a pool or a trust are down, and when it says that this is over.
//
//   two hosts; two minutes pass while work waits     // → an outage of both
//   the same; one reports in                         // → it ended
//   the same; both are deleted                       // → it ended with the second
//   the same; one is deleted, the other moves away   // → it ended with the move
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { DeleteHostHandler } from '@runners/application/commands/handlers/delete-host.handler';
import { DeregisterHostHandler } from '@runners/application/commands/handlers/deregister-host.handler';
import { HostHeartbeatHandler } from '@runners/application/commands/handlers/host-heartbeat.handler';
import {
  DeleteHostCommand,
  DeregisterHostCommand,
  HostHeartbeatCommand,
} from '@runners/application/commands/host.commands';
import type { HostOutageLocksPort } from '@runners/application/ports/host-outage-locks.port';
import type { SandboxUpkeepPort } from '@runners/application/ports/sandbox-upkeep.port';
import { PurgeStaleHosts } from '@runners/application/services/purge-stale-hosts.service';
import { WatchHostOutages } from '@runners/application/services/watch-host-outages.service';
import type { HostOutage } from '@runners/domain/aggregates/host-outage.aggregate';
import {
  aPullPool,
  aTrust,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import { hostCanBeAdded } from '@runners/domain/services/host-arrivals';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import {
  actorFor,
  changeActorIn,
} from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const SECOND = 1_000;

const STEPS = [
  'dev-host reports in',
  'dev-host reports in with no image it can start',
  'dev-host reports in through the trust',
  'spare-host reports in',
  'an admin deletes dev-host',
  'an admin deletes spare-host',
  'dev-host stops',
  'dev-host reports that it stops',
  '90 seconds pass',
  '30 seconds pass',
  'a day passes',
  'work comes or goes',
  'the pool is deleted',
] as const;

type Step = (typeof STEPS)[number];

type History = readonly Step[];

// How many seconds a step takes. Any other step takes one, so no host reports twice at the same moment.
const PASSES: Partial<Record<Step, number>> = {
  '90 seconds pass': 90,
  '30 seconds pass': 30,
  'a day passes': 24 * 60 * 60,
};

const SOURCES = ['pool', 'trust'] as const;

type Source = (typeof SOURCES)[number];

interface Outage {
  readonly hosts: readonly string[];
  readonly since: number;
}

interface Told {
  readonly told: readonly ('began' | 'ended')[];
  readonly open: Outage | null;
}

type Outcome = Readonly<Record<Source, Told>>;

const ONLINE_FOR = 90;
const TOLD_AFTER = 120;
const FORGOTTEN_AFTER = 24 * 60 * 60;

interface Host {
  readonly at: Source;
  readonly heard: number;
  readonly starts: boolean;
}

const expectedOf = (history: History): readonly Outcome[] => {
  // The hosts in the order in which Spotlight first heard from them.
  const hosts = new Map<string, Host>([
    ['dev-host', { at: 'pool', heard: 0, starts: true }],
    ['spare-host', { at: 'pool', heard: 0, starts: true }],
  ]);
  const open: Record<Source, Outage | null> = { pool: null, trust: null };
  let now = 0;
  let workWaits = true;
  let poolExists = true;

  const online = (host: Host): boolean => now - host.heard < ONLINE_FOR;
  const able = (source: Source) =>
    [...hosts].filter(([, host]) => host.at === source && host.starts);

  return history.map((step): Outcome => {
    const told: Record<Source, ('began' | 'ended')[]> = { pool: [], trust: [] };
    const over = (source: Source): void => {
      open[source] = null;
      told[source].push('ended');
    };
    const left = (source: Source): void => {
      if (
        open[source] &&
        (able(source).length === 0 ||
          able(source).some(([, host]) => online(host)))
      ) {
        over(source);
      }
    };
    const reportsIn = (name: string, at: Source, starts = true): void => {
      const known = hosts.get(name);

      // A host that is online stays where it is.
      if (known && known.at !== at && online(known)) {
        return;
      }

      hosts.set(name, { at, heard: now, starts });

      if (known && known.at !== at) {
        left(known.at);
      }
    };
    const deleted = (name: string): void => {
      const known = hosts.get(name);
      hosts.delete(name);

      if (known) {
        left(known.at);
      }
    };

    now += PASSES[step] ?? 1;

    switch (step) {
      case 'dev-host reports in':
        reportsIn('dev-host', 'pool');
        break;
      case 'dev-host reports in with no image it can start':
        reportsIn('dev-host', 'pool', false);
        break;
      case 'dev-host reports in through the trust':
        reportsIn('dev-host', 'trust');
        break;
      case 'spare-host reports in':
        reportsIn('spare-host', 'pool');
        break;
      case 'dev-host stops':
        hosts.delete('dev-host');
        break;
      case 'dev-host reports that it stops':
        // A report that Spotlight handles only after the host has left does not bring the host back.
        if (hosts.has('dev-host')) {
          reportsIn('dev-host', 'pool');
        }
        break;
      case 'an admin deletes dev-host':
        deleted('dev-host');
        break;
      case 'an admin deletes spare-host':
        deleted('spare-host');
        break;
      case 'work comes or goes':
        workWaits = !workWaits;
        break;
      case 'the pool is deleted':
        poolExists = false;
        break;
      case '90 seconds pass':
      case '30 seconds pass':
      case 'a day passes':
        break;
    }

    for (const [name, host] of hosts) {
      if (now - host.heard >= FORGOTTEN_AFTER) {
        hosts.delete(name);
      }
    }

    for (const source of SOURCES) {
      const exists = source === 'trust' || poolExists;
      const heard = Math.max(...able(source).map(([, host]) => host.heard));

      if (open[source]) {
        if (!exists || able(source).some(([, host]) => online(host))) {
          over(source);
        }
      } else if (
        exists &&
        workWaits &&
        able(source).length > 0 &&
        now - heard >= TOLD_AFTER
      ) {
        open[source] = {
          hosts: able(source).map(([name]) => name),
          since: heard,
        };
        told[source].push('began');
      }
    }

    return {
      pool: { told: told.pool, open: open.pool },
      trust: { told: told.trust, open: open.trust },
    };
  });
};

// dev-host is alone, moves to the trust and goes quiet there: the only way to an outage of the trust.
const QUIET_AT_THE_TRUST: History = [
  'an admin deletes spare-host',
  '90 seconds pass',
  'dev-host reports in through the trust',
  '90 seconds pass',
  '30 seconds pass',
];

// The last report of the only host arrives after the host has left, and nobody is told that the host is down.
const LATE_LAST_REPORT: History = [
  'an admin deletes spare-host',
  'dev-host stops',
  'dev-host reports that it stops',
  '90 seconds pass',
  '30 seconds pass',
];

// Spotlight accepts a move only once the host is offline, so four steps try one only after time passed.
const isTried = (history: History): boolean => {
  const move = history.indexOf('dev-host reports in through the trust');

  return (
    history.length > 0 &&
    (history.length < 4 ||
      move === -1 ||
      history.slice(0, move).some((step) => (PASSES[step] ?? 1) > 1))
  );
};

const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 4).filter(isTried),
  ...STEPS.map((step) => [...QUIET_AT_THE_TRUST, step]),
  ...STEPS.map((step) => [...LATE_LAST_REPORT, step]),
];

const START = Date.UTC(2026, 11, 20);

const POOL = aPullPool();

const TRUST = aTrust();

const SOURCE_OF = {
  pool: CredentialSource.ofId(POOL.id),
  trust: CredentialSource.ofId(TRUST.id),
};

const idOf = (name: string): string => `host-${name}-0000000000`;

const CREDENTIALS = {
  pool: { bearer: 'pool-token', trust: undefined },
  trust: { bearer: 'workload-token', trust: TRUST.id.value },
};

const shown = (outage: HostOutage | null): Outage | null =>
  outage && {
    hosts: outage.hosts,
    since: (outage.since.getTime() - START) / SECOND,
  };

const walked = async (history: History): Promise<readonly Outcome[]> => {
  const { hosts, stored } = storedHosts();
  let now = new Date(START);
  let workWaits = true;
  let pool = POOL;
  const open: Record<Source, HostOutage | null> = { pool: null, trust: null };
  let told: Record<Source, ('began' | 'ended')[]> = { pool: [], trust: [] };
  let ids = 0;

  const clock = { now: () => now, sleep: async () => {} };
  const sourceOf = (outage: HostOutage): Source =>
    outage.source.equals(SOURCE_OF.pool) ? 'pool' : 'trust';
  const tell = (outage: HostOutage): void => {
    for (const event of outage.pullEvents()) {
      told[sourceOf(outage)].push(
        event.kind === 'host-outage.began' ? 'began' : 'ended',
      );
    }
  };
  const outages = {
    add: async (outage: HostOutage) => {
      open[sourceOf(outage)] = outage;
      tell(outage);
    },
    remove: async (outage: HostOutage) => {
      open[sourceOf(outage)] = null;
      tell(outage);
    },
    all: async () => SOURCES.flatMap((source) => open[source] ?? []),
    ofSource: async (source: CredentialSource) =>
      open[source.equals(SOURCE_OF.pool) ? 'pool' : 'trust'],
  };
  const authenticator = {
    authenticate: async ({ trust }: { trust: string | undefined }) => ({
      source: SOURCE_OF[trust === undefined ? 'pool' : 'trust'],
      workspaceId: POOL.workspaceId,
      offer: RunnerOffer.none(),
      workingCopies: null,
    }),
  };
  const locks: HostOutageLocksPort = {
    holding: async (_source, work) => work(),
  };
  const failures: unknown[] = [];

  const reportIn = async (
    name: string,
    through: Source,
    { starts = true, stopping = false } = {},
  ): Promise<void> => {
    await new HostHeartbeatHandler(
      authenticator,
      hosts,
      partial<SandboxUpkeepPort>({
        canAddHost: async (host) => hostCanBeAdded(host, [], now),
        foundOn: async () => {},
        toDrainOn: async () => [],
        drainWarmOn: async () => {},
      }),
      outages,
      locks,
      clock,
    ).execute(
      new HostHeartbeatCommand(
        CREDENTIALS[through],
        idOf(name),
        'boot_1',
        {
          name,
          release: '0.9.0',
          containerRuntime: 'docker',
          capacity: 4,
          running: [],
          images: [
            {
              image: 'ghcr.io/acme/runner:main',
              isDefault: true,
              harnesses: starts ? [{ id: 'claude-code', models: [] }] : [],
              ...(starts ? {} : { unavailableReason: 'Can’t be pulled.' }),
            },
          ],
        },
        [],
        stopping,
      ),
    );
  };
  const deleted = async (name: string): Promise<void> => {
    await new DeleteHostHandler(
      partial<WorkspaceAccessPort>({
        permissionsIn: async () => ({
          workspaceId: POOL.workspaceId,
          slug: 'acme',
          plans: false,
          configures: false,
          scopes: new Set(['runners'] as const),
          isAdmin: true,
        }),
      }),
      hosts,
      outages,
      locks,
      clock,
    ).execute(new DeleteHostCommand('acme', idOf(name), actorFor().principal));
  };
  const watch = new WatchHostOutages(
    outages,
    hosts,
    partial<RunnerPoolRepository>({ find: async () => pool }),
    partial<RunnerTrustRepository>({ find: async () => TRUST }),
    { waitingIn: async () => ({ couldBeTakenWith: () => workWaits }) },
    locks,
    { generate: () => `outage_${++ids}` },
    clock,
    partial<LoggerPort>({
      error: (fields) => {
        failures.push(fields);
      },
    }),
  );

  const doing: Partial<Record<Step, () => Promise<void> | void>> = {
    'dev-host reports in': () => reportIn('dev-host', 'pool'),
    'dev-host reports in with no image it can start': () =>
      reportIn('dev-host', 'pool', { starts: false }),
    'dev-host reports in through the trust': () =>
      reportIn('dev-host', 'trust'),
    'dev-host reports that it stops': () =>
      reportIn('dev-host', 'pool', { stopping: true }),
    'spare-host reports in': () => reportIn('spare-host', 'pool'),
    'an admin deletes dev-host': () => deleted('dev-host'),
    'an admin deletes spare-host': () => deleted('spare-host'),
    'dev-host stops': async () => {
      const through = stored.get(idOf('dev-host'))?.hasSource(SOURCE_OF.trust)
        ? 'trust'
        : 'pool';

      await new DeregisterHostHandler(
        authenticator,
        hosts,
        partial<SandboxUpkeepPort>({
          drainWarmOn: async () => {},
          loseAllOn: async () => {},
        }),
        partial<LoggerPort>({}),
        clock,
      ).execute(
        new DeregisterHostCommand(CREDENTIALS[through], idOf('dev-host')),
      );
    },
    'work comes or goes': () => {
      workWaits = !workWaits;
    },
    'the pool is deleted': () => {
      pool = POOL.delete(changeActorIn());
    },
  };

  await reportIn('dev-host', 'pool');
  await reportIn('spare-host', 'pool');

  const all: Outcome[] = [];

  for (const step of history) {
    told = { pool: [], trust: [] };
    now = new Date(now.getTime() + (PASSES[step] ?? 1) * SECOND);
    await doing[step]?.();
    await new PurgeStaleHosts(hosts, clock).purgeStale();
    await watch.sweep();

    all.push({
      pool: { told: told.pool, open: shown(open.pool) },
      trust: { told: told.trust, open: shown(open.trust) },
    });
  }

  if (failures.length > 0) {
    throw new Error(`The sweep logged ${failures.length} failures`);
  }

  return all;
};

oracleProperty({
  id: 'runner-host-outages',
  law: {
    statement:
      'Spotlight begins one outage of a pull pool or a trust, naming its hosts and when it last heard from one of them, once none of its hosts that can start work has reported in for two minutes while work waits that they could take. It begins no second one while that one is open. The outage ends once such a host reports in, once the pool is deleted, or once the last such host leaves: an admin deletes it, or it reports in through another pool or trust. While a host is online, it stays where it is. A report that a host stops adds no host that Spotlight does not know, so one that arrives after the host has left begins no outage. The outage does not end when work stops waiting, when a host stops, when Spotlight forgets a host after a day, or when a host reports in that can start no image.',
    authority:
      "host-outage.aggregate.ts: 'It lasts until a host of the source reports in again, a person deletes its last host, that host moves to another pool or trust, or the source is gone' and 'Hosts that Spotlight forgot after a day of silence do not end it.' host-outages.ts: 'A host that serves no harness takes no work, so it neither counts nor keeps the others from being quiet.' watch-host-outages.service.spec.ts: 'raises an outage two minutes after the only host goes quiet while work waits that it could take, and only once', 'raises no outage while no work waits that the hosts could take, however long they are offline', 'ends the outage once a host comes back, and raises it again when the host goes again' and 'keeps the outage when Spotlight forgets its hosts after a day, and ends it once the pool is deleted'. host-heartbeat.handler.spec.ts: 'ends the outage of the pool or trust that its last host moved away from, under the lock of that one', 'keeps the outage while another offline host that can work is left where the host moved away from' and 'does not accept a host that reports through another pool or trust while it is still online through the first' and 'does not bring back a host whose report that it stops arrives after it left'.",
    limits:
      'No host has a sandbox here: a deleted host that says that it stops while a run still works on it is taken back, which sandbox-host-departures.oracle.test.mts shows. One pull pool with two hosts that start online, and one trust that only one of them can move to. At most four steps, or one step after that host moved to the trust and went quiet there, or after the only host left and its last report came late, each followed by the clean-up of old hosts and by a sweep. The two minutes count from the last report of the hosts that Spotlight still knows: when the last online host stops while another has been down for long, the outage begins at once. That is what the code does, not a rule. In four steps, the host tries to move only after time passed. A host that Spotlight forgot after a day is new where it reports in, so it moves from nowhere and ends no outage. No host reports twice at the same moment, no two sweeps run at once, and no two hosts leave at once or while a sweep runs: host-outages.e2e-spec.ts has those, with the real locks. Whether the waiting work fits the pool or the trust is given, not checked. Repositories are in memory, so that a move and the end of an outage are saved is left to that test too. The notice that the admins get is not part of it. Of what a report changes, only the pool or trust, the time and the images of the host count here. That a host never moves to another workspace, since when it is online, its boot, its first heartbeat and what it records are in runner-host.aggregate.spec.ts.',
  },
  owns: [
    'src/contexts/runners/application/services/watch-host-outages.service.ts#WatchHostOutages.sweep',
    'src/contexts/runners/application/commands/handlers/delete-host.handler.ts#DeleteHostHandler.execute',
    'src/contexts/runners/application/commands/handlers/host-heartbeat.handler.ts#HostHeartbeatHandler.execute',
    'src/contexts/runners/application/services/end-outage-if-last-host-of.ts#endOutageIfLastHostOf',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.raise',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.isOverWith',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.isOverOnceHostsLeave',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.end',
    'src/contexts/runners/domain/services/host-outages.ts#quietOf',
    'src/contexts/runners/domain/services/host-outages.ts#ofSources',
    'src/contexts/runners/domain/services/host-outages.ts#unraised',
    'src/contexts/runners/domain/services/host-outages.ts#tellsAPerson',
    'src/contexts/runners/domain/aggregates/runner-host.aggregate.ts#RunnerHost.reportThrough',
  ],
  histories: HISTORIES,
  label: (history) => history.join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('steps', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'what Spotlight tells after each step, and the outage that is open',
      seen(observations, 'steps'),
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
      name: 'it begins an outage while the hosts report in',
      law: 'what Spotlight tells after each step, and the outage that is open',
      history: { enumerated: 0 },
      corrupt: saying('steps', [
        {
          pool: { told: ['began'], open: { hosts: ['dev-host'], since: 0 } },
          trust: { told: [], open: null },
        },
      ]),
    },
  ],
});
