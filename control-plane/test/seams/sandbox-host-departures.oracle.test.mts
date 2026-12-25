// What becomes of a host and of the sandbox on it when the host goes: deleted by an admin, stopped, or silent.
//
//   a run works; an admin deletes the host; it says that it stops; sweep   // → the host is back while the run works
//   a run works; the host signs off; it says late that it stops            // → the host stays away, the sandbox is gone
//   a warm one waits; the host signs off                                   // → the sandbox is gone, and not lost while warm
import { DeregisterHostHandler } from '@runners/application/commands/handlers/deregister-host.handler';
import { HostHeartbeatHandler } from '@runners/application/commands/handlers/host-heartbeat.handler';
import {
  DeregisterHostCommand,
  HostHeartbeatCommand,
} from '@runners/application/commands/host.commands';
import type { HostOutageLocksPort } from '@runners/application/ports/host-outage-locks.port';
import { HostSources } from '@runners/application/services/host-sources.service';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import {
  aHost,
  aPullPool,
  HOST_ID,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  aSandbox,
  aWarmSandboxOn,
  DRAIN_POLICY,
  sandboxTokens,
  storedSandboxes,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import type { HostOutageRepository } from '@runners/domain/repositories/host-outage.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'an admin deletes the host',
  'the host reports',
  'the host says that it stops',
  'the host signs off',
  'the run ends, or its archive is saved',
  'Spotlight sweeps',
  '90 seconds pass',
  'an admin deletes the pool',
] as const;

type Step =
  | (typeof STEPS)[number]
  | '87 seconds pass'
  | '88 seconds pass'
  | '30 seconds pass, and the run or its archive reports';

const HOLDERS = ['a run', 'an archive', 'nobody', 'warm'] as const;

type Holder = (typeof HOLDERS)[number];

interface History {
  readonly holder: Holder;
  readonly steps: readonly Step[];
}

const SECOND = 1_000;
const SILENT = 90 * SECOND;
const ARCHIVE_LEASE = 120 * SECOND;

interface Outcome {
  readonly host: 'unknown' | 'online' | 'stopping';
  readonly sandbox: 'open' | 'draining' | 'gone';
  // How often Spotlight told the rest of itself that the sandbox is lost.
  readonly losses: number;
  readonly lostWhileWarm: boolean;
  // Whether the host was told in this step to stop the sandbox.
  readonly toldToStop: boolean;
}

const PASSES: Partial<Record<Step, number>> = {
  '90 seconds pass': SILENT,
  '87 seconds pass': 87 * SECOND,
  '88 seconds pass': 88 * SECOND,
  '30 seconds pass, and the run or its archive reports': 30 * SECOND,
};

const passes = (step: Step): number => PASSES[step] ?? SECOND;

const expectedOf = ({ holder, steps }: History): readonly Outcome[] => {
  let now = 0;
  let host: { stopping: boolean; heard: number } | null = {
    stopping: false,
    heard: 0,
  };
  let sandbox: Outcome['sandbox'] = 'open';
  let holds: Holder = holder;
  let losses = 0;
  let lostWhileWarm = false;
  let pool = true;
  let missedSince: number | null = null;
  let archiveUntil = ARCHIVE_LEASE;

  const loses = (): void => {
    if (sandbox !== 'gone') {
      lostWhileWarm = holds === 'warm';
      sandbox = 'gone';
      losses += 1;
    }
  };
  const warmDrains = (): void => {
    if (holds === 'warm' && sandbox === 'open') {
      sandbox = 'draining';
      holds = 'nobody';
    }
  };
  const works = (): boolean =>
    sandbox !== 'gone' &&
    (holds === 'a run' || (holds === 'an archive' && now < archiveUntil));
  const hears = (stopping: boolean): void => {
    missedSince = host ? missedSince : null;
    host = { stopping, heard: now };
  };

  return steps.map((step): Outcome => {
    now += passes(step);
    let toldToStop = false;

    switch (step) {
      case 'an admin deletes the host':
        host = null;
        break;
      case 'an admin deletes the pool':
        host = null;
        pool = false;
        break;
      case 'the host reports':
        if (pool) {
          hears(false);
          toldToStop = sandbox !== 'open';
        }
        break;
      case 'the host says that it stops':
        if (!pool) {
          break;
        }
        if (host) {
          warmDrains();
        }
        if (host || works()) {
          hears(true);
        }
        toldToStop =
          sandbox !== 'open' || holds === 'nobody' || holds === 'warm';
        break;
      case 'the host signs off':
        if (host) {
          warmDrains();
          loses();
          host = null;
        }
        break;
      case 'the run ends, or its archive is saved':
        if (holds !== 'warm' && sandbox !== 'gone') {
          holds = 'nobody';
        }
        break;
      case 'Spotlight sweeps':
        missedSince = host ? null : (missedSince ?? now);
        if (
          host
            ? now - host.heard >= SILENT
            : !pool || !works() || now - (missedSince ?? now) >= SILENT
        ) {
          loses();
        } else if (holds === 'an archive' && now >= archiveUntil) {
          holds = 'nobody';
        }
        break;
      case '30 seconds pass, and the run or its archive reports':
        if (holds === 'an archive' && works()) {
          archiveUntil = now + ARCHIVE_LEASE;
        }
        break;
      case '87 seconds pass':
      case '88 seconds pass':
      case '90 seconds pass':
        break;
    }

    return {
      host: !host ? 'unknown' : host.stopping ? 'stopping' : 'online',
      sandbox,
      losses,
      lostWhileWarm,
      toldToStop,
    };
  });
};

const MISSED: readonly Step[] = [
  'an admin deletes the host',
  'Spotlight sweeps',
];

const GOING_ON: readonly Step[] = [
  '30 seconds pass, and the run or its archive reports',
  'Spotlight sweeps',
];

// Each step takes a second, so the sweep after 88 seconds comes 89 seconds after the sweep before it.
const LONGER: readonly (readonly Step[])[] = [
  [...MISSED, '88 seconds pass', 'Spotlight sweeps', 'Spotlight sweeps'],
  // The host is back in time, and the sandbox lives on.
  [
    ...MISSED,
    '87 seconds pass',
    'the host reports',
    'Spotlight sweeps',
    'the run ends, or its archive is saved',
    'Spotlight sweeps',
  ],
  // The host is back after the end.
  [...MISSED, '90 seconds pass', 'Spotlight sweeps', 'the host reports'],
  // It is deleted a second time, with and without a sweep while it was back.
  [
    ...MISSED,
    '87 seconds pass',
    'the host reports',
    'Spotlight sweeps',
    ...MISSED,
    '88 seconds pass',
    'Spotlight sweeps',
    'Spotlight sweeps',
  ],
  [
    ...MISSED,
    '87 seconds pass',
    'the host reports',
    ...MISSED,
    '88 seconds pass',
    'Spotlight sweeps',
    'Spotlight sweeps',
  ],
  // A run or an archive that never stops reporting.
  [...MISSED, ...GOING_ON, ...GOING_ON, ...GOING_ON, ...GOING_ON],
];

const HISTORIES: readonly History[] = HOLDERS.flatMap((holder) =>
  [...sequences(STEPS, 4).filter((steps) => steps.length > 0), ...LONGER].map(
    (steps) => ({ holder, steps }),
  ),
);

const LATE_REPORT = 'the host signs off; the host says that it stops';

const START = Date.UTC(2026, 11, 24);
const RUN = RunId.of('run_1');
const SANDBOX = 'sandbox_1';

const startedFor = (holder: Holder, at: Date): Sandbox => {
  const host = aHost({ at });

  if (holder === 'warm') {
    return aWarmSandboxOn(host, SANDBOX);
  }

  const working = aSandbox({
    id: SANDBOX,
    workspaceId: host.workspaceId,
    hostId: HOST_ID,
    source: host.source,
    at,
  });

  switch (holder) {
    case 'a run':
      return working;
    case 'an archive':
      return working.holdArchiveOf(RUN, 1, at).releaseRun(RUN, at);
    case 'nobody':
      return working.releaseRun(RUN, at);
  }
};

const walked = async ({
  holder,
  steps,
}: History): Promise<readonly Outcome[]> => {
  let now = new Date(START);
  let losses = 0;
  let poolExists = true;
  const { stored: hostsNow, hosts } = storedHosts(
    aHost({ at: now, sandboxes: [SANDBOX] }),
  );
  const started = startedFor(holder, now);
  started.pullEvents();
  const { stored, sandboxes, placements } = storedSandboxes(
    {
      silentHosts: () => {
        const host = hostsNow.get(HOST_ID.value);
        return host?.isOnlineAt(now) ? [] : [HOST_ID.value];
      },
    },
    started,
  );
  const save = sandboxes.save.getMockImplementation();
  sandboxes.save.mockImplementation(async (saved) => {
    losses += saved
      .pullEvents()
      .filter((event) => event.kind === 'sandbox.lost').length;
    await save?.(saved);
  });

  const clock = { now: () => now, sleep: async () => {} };
  const failures: unknown[] = [];
  const logger = partial<LoggerPort>({
    info: () => {},
    error: (fields) => {
      failures.push(fields);
    },
  });
  const service = new Sandboxes(
    sandboxes,
    hosts,
    placements,
    DRAIN_POLICY,
    { generate: () => 'sandbox_other' },
    sandboxTokens(),
    clock,
    logger,
    new HostSources(
      partial<RunnerPoolRepository>({
        find: async () => (poolExists ? aPullPool() : null),
      }),
      partial<RunnerTrustRepository>({}),
    ),
    entriesApart(() => clock.now()).apart,
  );
  const authenticator = {
    authenticate: async () =>
      poolExists
        ? {
            source: aHost().source,
            workspaceId: aHost().workspaceId,
            offer: RunnerOffer.none(),
            workingCopies: null,
          }
        : null,
  };
  const heartbeats = new HostHeartbeatHandler(
    authenticator,
    hosts,
    service,
    partial<HostOutageRepository>({}),
    partial<HostOutageLocksPort>({}),
    clock,
  );
  const signOffs = new DeregisterHostHandler(
    authenticator,
    hosts,
    service,
    logger,
    clock,
  );
  const credential = { bearer: 'token', trust: undefined };

  let toldToStop = false;
  const reports = async (stopping: boolean): Promise<void> => {
    const answer = await heartbeats.execute(
      new HostHeartbeatCommand(
        credential,
        HOST_ID.value,
        'boot_1',
        {
          name: 'build-box',
          release: '0.9.0',
          containerRuntime: 'docker',
          capacity: 4,
          running: [],
          images: [],
        },
        [SANDBOX],
        stopping,
      ),
    );
    toldToStop =
      answer.outcome === 'accepted' && answer.drain.includes(SANDBOX);
  };
  const doing: Partial<Record<Step, () => Promise<void>>> = {
    'an admin deletes the host': async () => {
      hostsNow.delete(HOST_ID.value);
    },
    'an admin deletes the pool': async () => {
      poolExists = false;
      hostsNow.delete(HOST_ID.value);
    },
    'the host reports': () => reports(false),
    'the host says that it stops': () => reports(true),
    'the host signs off': async () => {
      await signOffs.execute(
        new DeregisterHostCommand(credential, HOST_ID.value),
      );
    },
    'the run ends, or its archive is saved': async () => {
      await service.releaseRun(RUN.value, now);
      const kept = stored.get(SANDBOX);
      const released = kept?.releaseArchiveOf(RUN, 1, now);
      if (kept?.isLive && released && released !== kept) {
        await sandboxes.save(released);
      }
    },
    'Spotlight sweeps': () => service.drainIdle(now),
    '30 seconds pass, and the run or its archive reports': async () => {
      await service.renewArchive(SANDBOX, RUN.value, 1, now);
    },
  };

  const all: Outcome[] = [];

  for (const step of steps) {
    now = new Date(now.getTime() + passes(step));
    toldToStop = false;
    await doing[step]?.();

    const host = hostsNow.get(HOST_ID.value);
    const sandbox = stored.get(SANDBOX);
    const state = sandbox?.current;

    if (!sandbox || !state) {
      throw new Error('The sandbox is not on its host');
    }

    all.push({
      host: !host ? 'unknown' : host.isStopping ? 'stopping' : 'online',
      sandbox: state,
      losses,
      lostWhileWarm: sandbox.lostWhileWarm,
      toldToStop,
    });
  }

  if (failures.length > 0) {
    throw new Error(`Spotlight logged ${failures.length} failures`);
  }

  return all;
};

oracleProperty({
  id: 'sandbox-host-departures',
  law: {
    statement:
      'When a host signs off, Spotlight forgets it and ends the sandbox on it at once, whoever holds it. A warm one drains first, so that it does not count as lost. A host that an admin deletes just goes: its sandbox ends at the next sweep, unless a run works in it or an archive of it is being saved. Then the host has 90 seconds from the first sweep that missed it to come back, whatever the run or the archive still reports. If it does, the sandbox lives on, and a later deletion starts a new 90 seconds. When the pool of the host is deleted too, the sandbox ends at the next sweep, whoever holds it. When such a host says that it stops, Spotlight takes it back only while a run works in a sandbox on it, or an archive of one is being saved, so that these can finish. Otherwise a report that a host stops brings no host back, so neither does one that arrives after the sign-off. The sweep also ends the sandbox of a host that is silent for 90 seconds. A sandbox is lost at most once.',
    authority:
      "deregister-host.handler.spec.ts: 'ends the sandboxes of a host after it drained the warm ones, and before it removes the host'. host-heartbeat.handler.spec.ts: 'takes a deleted host back when it says that it stops while a run works on it, so that the run can finish' and 'does not bring back a host whose report that it stops arrives after it left'. host-arrivals.spec.ts. sandbox.aggregate.spec.ts: 'has 90 seconds from the first time it was missed while a run works in it, whatever still reports', 'is lost when its host is silent past the online window, and kept while the host is online' and 'drains when its host stops, so that it does not count as lost'. host-sources.service.spec.ts.",
    limits:
      "One host with one sandbox, one run and one archive of it, at most four steps, and some longer histories. A known gap: when no report of a deleted host arrives before it signs off, the sign-off finds no host and ends nothing. A sandbox that a run or an archive holds then stays for the 90 seconds, and a report that arrives in that time can bring the host back; it then counts as online for 90 seconds and stays listed as offline for up to a day. A run on a deleted host is lost when its host needs longer than the 90 seconds to come back. Sweeps come every 30 seconds, so up to two and a half minutes can pass between the deletion and the end; the token of the sandbox works until then. A deleted trust is covered by host-sources.service.spec.ts. The rule covers only reports that say that the host stops: an ordinary one that is still being handled when the host signs off can add it again too. The host is deleted in the store, not by an admin's command. That the run itself goes on with its next attempt is decided by its own lease in the Runs context, not here. No two steps happen at once: host-heartbeat.handler.spec.ts has a report that meets a sign-off. The store and the queries are those of the fakes.",
  },
  owns: [
    'src/contexts/runners/application/commands/handlers/deregister-host.handler.ts#DeregisterHostHandler.execute',
    'src/contexts/runners/application/services/sandboxes.service.ts#Sandboxes.loseAllOn',
    'src/contexts/runners/application/services/sandboxes.service.ts#Sandboxes.canAddHost',
    'src/contexts/runners/domain/services/host-arrivals.ts#hostCanBeAdded',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.worksOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.withoutHost',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.foundOn',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.isHostedBy',
    'src/contexts/runners/application/services/sandboxes.service.ts#Sandboxes.foundOn',
    'src/contexts/runners/application/services/host-sources.service.ts#HostSources.exists',
  ],
  histories: HISTORIES,
  label: ({ holder, steps }) => `${holder}: ${steps.join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('steps', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'the host and its sandbox after each step',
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
      name: 'nothing is known of a step',
      law: 'the host and its sandbox after each step',
      history: { enumerated: 0 },
      corrupt: saying('steps', []),
    },
    {
      name: 'a late report brings back a host that signed off',
      law: 'the host and its sandbox after each step',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ holder, steps }) =>
            holder === 'a run' && steps.join('; ') === LATE_REPORT,
        ),
      },
      corrupt: saying('steps', [
        {
          host: 'unknown',
          sandbox: 'gone',
          losses: 1,
          lostWhileWarm: false,
          toldToStop: false,
        },
        {
          host: 'stopping',
          sandbox: 'gone',
          losses: 1,
          lostWhileWarm: false,
          toldToStop: true,
        },
      ]),
    },
  ],
});
