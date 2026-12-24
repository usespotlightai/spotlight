// When Spotlight tells the admins that the hosts of a pool are down, and when it says that this is over.
//
//   two hosts; two minutes pass while work waits     // → an outage of both
//   the same; one reports in                         // → it ended
//   the same; both are deleted                       // → it ended with the second
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { DeleteHostHandler } from '@runners/application/commands/handlers/delete-host.handler';
import { DeregisterHostHandler } from '@runners/application/commands/handlers/deregister-host.handler';
import { HostHeartbeatHandler } from '@runners/application/commands/handlers/host-heartbeat.handler';
import {
  DeleteHostCommand,
  DeregisterHostCommand,
  HostHeartbeatCommand,
} from '@runners/application/commands/host.commands';
import type { SandboxUpkeepPort } from '@runners/application/ports/sandbox-upkeep.port';
import { PurgeStaleHosts } from '@runners/application/services/purge-stale-hosts.service';
import { WatchHostOutages } from '@runners/application/services/watch-host-outages.service';
import type { HostOutage } from '@runners/domain/aggregates/host-outage.aggregate';
import {
  aPullPool,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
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
  'spare-host reports in',
  'an admin deletes dev-host',
  'an admin deletes spare-host',
  'dev-host stops',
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

interface Outage {
  readonly hosts: readonly string[];
  readonly since: number;
}

interface Outcome {
  readonly told: readonly ('began' | 'ended')[];
  readonly open: Outage | null;
}

const ONLINE_FOR = 90;
const TOLD_AFTER = 120;
const FORGOTTEN_AFTER = 24 * 60 * 60;

const expectedOf = (history: History): readonly Outcome[] => {
  // The hosts in the order in which Spotlight first heard from them.
  const hosts = new Map([
    ['dev-host', { heard: 0, starts: true }],
    ['spare-host', { heard: 0, starts: true }],
  ]);
  let now = 0;
  let workWaits = true;
  let poolExists = true;
  let open: Outage | null = null;

  const online = (host: { heard: number }): boolean =>
    now - host.heard < ONLINE_FOR;
  const able = () => [...hosts].filter(([, host]) => host.starts);

  return history.map((step): Outcome => {
    const told: ('began' | 'ended')[] = [];
    const over = (): void => {
      open = null;
      told.push('ended');
    };

    now += PASSES[step] ?? 1;

    switch (step) {
      case 'dev-host reports in':
        hosts.set('dev-host', { heard: now, starts: true });
        break;
      case 'dev-host reports in with no image it can start':
        hosts.set('dev-host', { heard: now, starts: false });
        break;
      case 'spare-host reports in':
        hosts.set('spare-host', { heard: now, starts: true });
        break;
      case 'dev-host stops':
        hosts.delete('dev-host');
        break;
      case 'an admin deletes dev-host':
      case 'an admin deletes spare-host':
        if (
          hosts.delete(step.slice('an admin deletes '.length)) &&
          open &&
          (able().length === 0 || able().some(([, host]) => online(host)))
        ) {
          over();
        }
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

    const heard = Math.max(...able().map(([, host]) => host.heard));

    if (open) {
      if (!poolExists || able().some(([, host]) => online(host))) {
        over();
      }
    } else if (
      poolExists &&
      workWaits &&
      able().length > 0 &&
      now - heard >= TOLD_AFTER
    ) {
      open = { hosts: able().map(([name]) => name), since: heard };
      told.push('began');
    }

    return { told, open };
  });
};

const START = Date.UTC(2026, 11, 20);

const POOL = aPullPool();

const idOf = (name: string): string => `host-${name}-0000000000`;

const CREDENTIAL = { bearer: 'pool-token', trust: undefined };

const walked = async (history: History): Promise<readonly Outcome[]> => {
  const { hosts } = storedHosts();
  let now = new Date(START);
  let workWaits = true;
  let pool = POOL;
  let open: HostOutage | null = null;
  let told: ('began' | 'ended')[] = [];
  let ids = 0;

  const clock = { now: () => now, sleep: async () => {} };
  const tell = (outage: HostOutage): void => {
    for (const event of outage.pullEvents()) {
      told.push(event.kind === 'host-outage.began' ? 'began' : 'ended');
    }
  };
  const outages = {
    add: async (outage: HostOutage) => {
      open = outage;
      tell(outage);
    },
    remove: async (outage: HostOutage) => {
      open = null;
      tell(outage);
    },
    all: async () => (open ? [open] : []),
    ofSource: async () => open,
  };
  const authenticator = {
    authenticate: async () => ({
      source: CredentialSource.ofId(POOL.id),
      workspaceId: POOL.workspaceId,
      offer: RunnerOffer.none(),
      workingCopies: null,
    }),
  };
  const failures: unknown[] = [];

  const reportIn = async (name: string, starts: boolean): Promise<void> => {
    await new HostHeartbeatHandler(
      authenticator,
      hosts,
      partial<SandboxUpkeepPort>({ toDrainOn: async () => [] }),
      clock,
    ).execute(
      new HostHeartbeatCommand(
        CREDENTIAL,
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
        false,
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
      { inTransaction: async (work) => work() },
      clock,
    ).execute(new DeleteHostCommand('acme', idOf(name), actorFor().principal));
  };
  const watch = new WatchHostOutages(
    outages,
    hosts,
    partial<RunnerPoolRepository>({ find: async () => pool }),
    partial<RunnerTrustRepository>({}),
    { waitingIn: async () => ({ couldBeTakenWith: () => workWaits }) },
    { generate: () => `outage_${++ids}` },
    clock,
    partial<LoggerPort>({
      error: (fields) => {
        failures.push(fields);
      },
    }),
  );

  const doing: Partial<Record<Step, () => Promise<void> | void>> = {
    'dev-host reports in': () => reportIn('dev-host', true),
    'dev-host reports in with no image it can start': () =>
      reportIn('dev-host', false),
    'spare-host reports in': () => reportIn('spare-host', true),
    'an admin deletes dev-host': () => deleted('dev-host'),
    'an admin deletes spare-host': () => deleted('spare-host'),
    'dev-host stops': async () => {
      await new DeregisterHostHandler(authenticator, hosts).execute(
        new DeregisterHostCommand(CREDENTIAL, idOf('dev-host')),
      );
    },
    'work comes or goes': () => {
      workWaits = !workWaits;
    },
    'the pool is deleted': () => {
      pool = POOL.delete(changeActorIn());
    },
  };

  await reportIn('dev-host', true);
  await reportIn('spare-host', true);

  const all: Outcome[] = [];

  for (const step of history) {
    told = [];
    now = new Date(now.getTime() + (PASSES[step] ?? 1) * SECOND);
    await doing[step]?.();
    await new PurgeStaleHosts(hosts, clock).purgeStale();
    await watch.sweep();

    const outage = firstOf(await outages.all());

    all.push({
      told,
      open: outage
        ? {
            hosts: outage.hosts,
            since: (outage.since.getTime() - START) / SECOND,
          }
        : null,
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
      'Spotlight begins one outage of a pull pool, naming its hosts and when it last heard from one of them, once none of its hosts that can start work has reported in for two minutes while work waits that they could take. It begins no second one while that one is open. The outage ends once such a host reports in, once the pool is deleted, or once an admin deletes the last such host. It does not end when work stops waiting, when a host stops, when Spotlight forgets a host after a day, or when a host reports in that can start no image.',
    authority:
      "host-outage.aggregate.ts: 'It lasts until a host of the source reports in again, a person deletes its last host, or the source is gone' and 'Hosts that Spotlight forgot after a day of silence do not end it.' host-outages.ts: 'A host that serves no harness takes no work, so it neither counts nor keeps the others from being quiet.' watch-host-outages.service.spec.ts: 'raises an outage two minutes after the only host goes quiet while work waits that it could take, and only once', 'raises no outage while no work waits that the hosts could take, however long they are offline', 'ends the outage once a host comes back, and raises it again when the host goes again' and 'keeps the outage when Spotlight forgets its hosts after a day, and ends it once the pool is deleted'.",
    limits:
      'One pull pool with two hosts that start online, and at most four steps, each followed by the clean-up of old hosts and by a sweep. The two minutes count from the last report of the hosts that Spotlight still knows: when the last online host stops while another has been down for long, the outage begins at once. That is what the code does, not a rule. No host reports twice at the same moment or moves to another pool, and no two sweeps run at once. The notice that the admins get is not part of it.',
  },
  owns: [
    'src/contexts/runners/application/services/watch-host-outages.service.ts#WatchHostOutages.sweep',
    'src/contexts/runners/application/commands/handlers/delete-host.handler.ts#DeleteHostHandler.execute',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.raise',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.isOverWith',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.isOverOnceHostsAreDeleted',
    'src/contexts/runners/domain/aggregates/host-outage.aggregate.ts#HostOutage.end',
    'src/contexts/runners/domain/services/host-outages.ts#HostOutages.quietOf',
    'src/contexts/runners/domain/services/host-outages.ts#HostOutages.ofSources',
    'src/contexts/runners/domain/services/host-outages.ts#HostOutages.unraised',
    'src/contexts/runners/domain/services/host-outages.ts#HostOutages.tellsAPerson',
  ],
  histories: sequences(STEPS, 4).filter((steps) => steps.length > 0),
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
        { told: ['began'], open: { hosts: ['dev-host'], since: 0 } },
      ]),
    },
  ],
});
