// Which servers of a task the page shows, and whether each runs, while sandboxes of the task come and go.
//
//   it leaves the web server running                             // → web, stopped
//   the same; it reports web                                     // → web, running
//   the same; a run starts a new sandbox                         // → web, stopped
//   the same; the old sandbox reports web                        // → web, stopped: the old one is too late
//   docs is left running, and before that is written:
//     a run starts a new sandbox; it leaves the web server running   // → web, stopped: what the new one kept stays
import { SandboxRetirement } from '@runners/application/services/sandbox-retirement.service';
import {
  type ReportedPort,
  SandboxServers,
} from '@runners/application/services/sandbox-servers.service';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import { storedKeptServers } from '@runners/domain/aggregates/kept-servers.fake-spec';
import {
  aHost,
  HOST_ID,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  DRAIN_POLICY,
  sandboxTokens,
  storedSandboxes,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import { runnersSubscribers } from '@runners/presentation/events/runners.subscribers';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'a run starts a new sandbox',
  'its run ends',
  'its host loses it',
  'the task is finished',
  'the task starts over',
  'it reports web',
  'it reports no server',
  'it leaves web running',
  'it leaves docs running',
  'the old sandbox reports web',
] as const;

type Step = (typeof STEPS)[number];

type Server = 'web' | 'docs';

const MOMENTS = [
  'before the list is read',
  'before the list is written',
  'after the list is written',
] as const;

type Moment = (typeof MOMENTS)[number];

interface History {
  readonly steps: readonly Step[];
  // Then it leaves docs running, and at that moment of it, the other steps happen.
  readonly late: {
    readonly at: Moment;
    readonly meanwhile: readonly Step[];
  } | null;
}

interface Shown {
  readonly server: Server;
  readonly state: 'running' | 'stopped';
}

interface Place {
  is: 'open' | 'retiring' | 'draining' | 'gone';
  held: boolean;
  listens: boolean;
}

const expectedOf = (history: History): readonly (readonly Shown[])[] => {
  let current: Place = { is: 'open', held: true, listens: false };
  const list: {
    kept: { readonly by: Place; readonly servers: readonly Server[] } | null;
    written: number;
  } = { kept: null, written: 0 };

  const isUp = (place: Place): boolean =>
    place.is === 'open' || place.is === 'retiring';
  const ends = (place: Place, is: 'draining' | 'gone'): void => {
    place.is = is;
    place.listens = false;
  };
  const forget = (): void => {
    list.written += list.kept ? 1 : 0;
    list.kept = null;
  };
  const leaves = (place: Place, server: Server): void => {
    if (place.is !== 'open') {
      return;
    }

    const before = list.kept?.by === place ? list.kept.servers : [];
    const servers = [server, ...before.filter((each) => each !== server)];

    // The same list again is not written.
    list.written += servers.join() === before.join() ? 0 : 1;
    list.kept = { by: place, servers };
  };
  const doing: Record<Step, () => void> = {
    'a run starts a new sandbox': () => {
      if (isUp(current)) {
        ends(current, 'draining');
      }
      current = { is: 'open', held: true, listens: false };
    },
    'its run ends': () => {
      current.held = false;
      if (current.is === 'retiring') {
        ends(current, 'draining');
      }
    },
    'its host loses it': () => ends(current, 'gone'),
    'the task is finished': () => {
      if (current.is === 'open' && current.held) {
        current.is = 'retiring';
      } else if (current.is === 'open') {
        ends(current, 'draining');
      }
      forget();
    },
    'the task starts over': () => {
      if (isUp(current)) {
        ends(current, 'draining');
      }
      forget();
    },
    'it reports web': () => {
      current.listens = isUp(current);
    },
    'it reports no server': () => {
      current.listens = false;
    },
    'it leaves web running': () => leaves(current, 'web'),
    'it leaves docs running': () => leaves(current, 'docs'),
    'the old sandbox reports web': () => {},
  };
  const shown = (): readonly Shown[] => [
    ...(current.listens ? [{ server: 'web', state: 'running' } as const] : []),
    ...(list.kept?.servers ?? [])
      .filter((each) => !(each === 'web' && current.listens))
      .map((server) => ({ server, state: 'stopped' }) as const),
  ];

  const all = history.steps.map((step) => {
    doing[step]();
    return shown();
  });

  if (history.late) {
    const { at, meanwhile } = history.late;
    const old = current;

    if (at === 'after the list is written') {
      leaves(old, 'docs');
    }

    const before = list.written;
    meanwhile.forEach((step) => doing[step]());

    // Its sandbox stopped keeping servers before all was done, and the list is still its own.
    if (
      old.is !== 'open' &&
      (at === 'before the list is written'
        ? list.written === before
        : at === 'after the list is written' && list.kept?.by === old)
    ) {
      forget();
    } else if (at !== 'after the list is written') {
      leaves(old, 'docs');
    }

    all.push(shown());
  }

  return all;
};

const LEFT: readonly Step[] = ['it leaves web running'];

const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 3).flatMap((steps) =>
    steps.length > 0
      ? [
          { steps, late: null },
          { steps: [...LEFT, ...steps], late: null },
        ]
      : [],
  ),
  ...[[], LEFT].flatMap((steps) =>
    MOMENTS.flatMap((at) =>
      sequences(STEPS, 2).map((meanwhile) => ({
        steps,
        late: { at, meanwhile },
      })),
    ),
  ),
];

const AT = new Date('2026-12-24T10:00:00.000Z');

const TASK = { workspaceId: 'ws_1', key: 'work/task-task_1' };

const PORTS: Record<Server, number> = { web: 5173, docs: 6006 };

const portOf = (server: Server): ReportedPort => ({
  port: PORTS[server],
  address: '127.0.0.1',
  process: 'node',
  command: ['node', server],
  cwd: '/workspace',
  title: null,
});

const storedPorts = (): SandboxPortsRepository => {
  const stored = new Map<string, SandboxPorts>();
  const store = async (ports: SandboxPorts) => {
    stored.set(ports.sandboxId.value, ports);
  };

  return {
    find: async (id) => stored.get(id.value) ?? null,
    add: store,
    save: store,
    remove: async (ports) => {
      stored.delete(ports.sandboxId.value);
    },
  };
};

const walked = async (
  history: History,
): Promise<readonly (readonly Shown[])[]> => {
  const { sandboxes } = storedSandboxes();
  const kept = storedKeptServers();
  const clock = { now: () => AT, sleep: async () => {} };
  let ids = 0;
  const service = new Sandboxes(
    sandboxes,
    storedHosts(aHost({ at: AT })).hosts,
    storedSandboxes().placements,
    DRAIN_POLICY,
    { generate: () => `sandbox_${++ids}` },
    sandboxTokens(),
    clock,
    partial<LoggerPort>({ info: () => {} }),
    { of: async () => null },
  );
  const servers = new SandboxServers(
    service,
    sandboxes,
    storedPorts(),
    kept,
    service,
    partial({}),
    clock,
  );
  const retirement = new SandboxRetirement(service, servers);
  const subscribers = runnersSubscribers({
    deleting: partial({}),
    hosts: partial({}),
    sandboxes: partial({}),
    platformPools: partial({}),
    servers,
  });

  const save = sandboxes.save.getMockImplementation();
  sandboxes.save.mockImplementation(async (sandbox: Sandbox) => {
    await save?.(sandbox);

    for (const event of sandbox.pullEvents()) {
      for (const each of subscribers) {
        if (each.kinds.includes(event.kind)) {
          await each.handle(event, { id: 'event_1', recordedAt: AT });
        }
      }
    }
  });

  let runs = 0;
  let current = { id: '', token: '' };
  let old: typeof current | null = null;
  const startsForARun = async (): Promise<void> => {
    old = current.id === '' ? null : current;
    current = await service.holdForRun(
      {
        ...TASK,
        line: 'line_1',
        lineFingerprint: 'fingerprint_1',
        hostId: HOST_ID.value,
        runId: `run_${++runs}`,
      },
      AT,
    );
  };
  const reports = (from: typeof current, ...listening: readonly Server[]) =>
    servers.report(from.id, from.token, listening.map(portOf));
  const leaves = (from: typeof current, server: Server) =>
    servers.keep(from.id, from.token, [{ ...portOf(server), label: null }]);

  const doing: Record<Step, () => Promise<unknown>> = {
    'a run starts a new sandbox': startsForARun,
    'its run ends': () => service.releaseRun(`run_${runs}`, AT),
    'its host loses it': () =>
      service.droppedBy(HOST_ID, SandboxId.of(current.id), AT),
    'the task is finished': () => retirement.retire(TASK.workspaceId, TASK.key),
    'the task starts over': () =>
      retirement.replace(TASK.workspaceId, TASK.key),
    'it reports web': () => reports(current, 'web'),
    'it reports no server': () => reports(current),
    'it leaves web running': () => leaves(current, 'web'),
    'it leaves docs running': () => leaves(current, 'docs'),
    'the old sandbox reports web': async () => old && reports(old, 'web'),
  };
  const shown = async (): Promise<readonly Shown[]> =>
    (await servers.serversIn(TASK.workspaceId, TASK.key)).map((each) => ({
      server: each.port === PORTS.web ? 'web' : 'docs',
      state: each.state,
    }));

  await startsForARun();

  const all: (readonly Shown[])[] = [];

  for (const step of history.steps) {
    await doing[step]();
    all.push(await shown());
  }

  if (history.late) {
    const { at, meanwhile } = history.late;
    const waiting = [meanwhile];
    const happens = async (): Promise<void> => {
      for (const step of waiting.pop() ?? []) {
        await doing[step]();
      }
    };
    // Whichever way the list is written first: added, or saved.
    const pausing =
      <Args extends readonly unknown[], Done>(
        work: ((...args: Args) => Promise<Done>) | undefined,
        moment: Moment,
      ) =>
      async (...args: Args): Promise<Done> => {
        if (!work) {
          throw new Error('The repository does nothing');
        }
        if (at !== moment) {
          return work(...args);
        }
        if (moment !== 'after the list is written') {
          await happens();
          return work(...args);
        }
        const done = await work(...args);
        await happens();
        return done;
      };

    kept.find.mockImplementation(
      pausing(kept.find.getMockImplementation(), 'before the list is read'),
    );
    for (const write of [kept.add, kept.save]) {
      write.mockImplementation(
        pausing(
          pausing(write.getMockImplementation(), 'before the list is written'),
          'after the list is written',
        ),
      );
    }

    await leaves(current, 'docs');

    if (waiting.length > 0) {
      throw new Error('Nothing happened while the servers were kept');
    }

    all.push(await shown());
  }

  return all;
};

oracleProperty({
  id: 'sandbox-servers',
  law: {
    statement:
      'The page shows the servers that the open sandbox of a task reports as running, and as stopped the ones that a sandbox of the task left running and that do not listen now. A sandbox that closes shows no running server any more. What it left stays as stopped until a newer sandbox says what it leaves, or the task is finished or starts over. A sandbox adds each server that it leaves to its own, latest first, and takes the place of those of an earlier sandbox. A sandbox that closed, or that closes once its run ends, changes nothing with a late word. If it closes while its word is being written, its own servers are forgotten, and never those that a newer sandbox left.',
    authority:
      "sandbox-servers.service.spec.ts: 'keeps nothing for a sandbox that retires, and forgets what it kept when the sandbox retired or drained meanwhile', 'keeps nothing for a sandbox with no key, nor for a sandbox that is no longer open', 'leaves what a sandbox kept before when it reports once more after it closed' and 'leaves what a new sandbox kept when it took the place of the old one while the report of the old one was kept, %s'. kept-servers.aggregate.spec.ts: 'replaces the servers another sandbox of the key kept with the report of the new one' and 'puts the latest servers first and names each port once'. sandbox-retirement.service.spec.ts: 'forgets the kept servers once the work of a sandbox ends or its sandbox is replaced'.",
    limits:
      'One task with two servers, and labels, titles and commands that never differ. At most three steps, or three after it left a server running, or two while one word is written: before the list is read, before it is written, or after. Left out: the task forgets its servers, and a new sandbox starts and leaves servers, all while one write of the old sandbox waits. The version of the list starts again there, so the late write would win. A new sandbox takes seconds to start and a write takes milliseconds. A server shows as running until its sandbox reports again or closes, so for up to a minute and a half after its host goes quiet. Whether the new sandbox takes over the servers of the old one is up to its runner. Repositories are in memory, and an event is handled at once. That what a closing sandbox kept is forgotten even when the task goes on is what the code does.',
  },
  owns: [
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.keep',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.report',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.forget',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.forgetKept',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.removeKept',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.serversIn',
    'src/contexts/runners/application/services/sandbox-retirement.service.ts#SandboxRetirement.retire',
    'src/contexts/runners/application/services/sandbox-retirement.service.ts#SandboxRetirement.replace',
    'src/contexts/runners/domain/aggregates/kept-servers.aggregate.ts#KeptServers.keep',
    'src/contexts/runners/domain/aggregates/kept-servers.aggregate.ts#KeptServers.isKeptIn',
  ],
  histories: HISTORIES,
  label: ({ steps, late }) =>
    [
      ...steps,
      ...(late
        ? [
            `it leaves docs running, and ${late.at}: ${late.meanwhile.join(', ') || 'nothing'}`,
          ]
        : []),
    ].join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('shown', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'shown',
      'the servers that the page shows after each step',
      seen(observations, 'shown'),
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
      name: 'it shows a server that nobody left or reported',
      law: 'the servers that the page shows after each step',
      history: { enumerated: 0 },
      corrupt: saying('shown', [[{ server: 'web', state: 'running' }]]),
    },
  ],
});
