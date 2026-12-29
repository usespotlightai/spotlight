// Which servers of a task the page shows, and whether each runs, while sandboxes of the task come and go.
//
//   it leaves the web server running                             // → web, stopped
//   the same; it reports web                                     // → web, running
//   the same; a run starts a new sandbox                         // → web, stopped
//   the same; the old sandbox reports web                        // → web, stopped: the old one is too late
//   docs is left running, and before that is written:
//     a run starts a new sandbox; it leaves the web server running   // → web, stopped: what the new one kept stays
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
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
import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  DRAIN_POLICY,
  sandboxTokens,
  storedSandboxes,
  theSandbox,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { KeptServersChanged } from '@runners/domain/events/kept-servers-changed.event';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import { runnersSubscribers } from '@runners/presentation/events/runners.subscribers';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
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
  'before its sandbox is held',
  'before the list is written',
] as const;

type Moment = (typeof MOMENTS)[number];

const CHANGES_THE_SANDBOX: readonly Step[] = [
  'a run starts a new sandbox',
  'its run ends',
  'its host loses it',
  'the task is finished',
  'the task starts over',
];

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

interface Outcome {
  readonly shown: readonly Shown[];
  // How often open pages heard that the list of what was left changed.
  readonly told: number;
}

interface Place {
  is: 'open' | 'retiring' | 'draining' | 'gone';
  held: boolean;
  listens: boolean;
}

const expectedOf = (history: History): readonly Outcome[] => {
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
  let told = 0;
  const outcome = (): Outcome => {
    const before = told;
    told = list.written;

    return { shown: shown(), told: told - before };
  };
  const shown = (): readonly Shown[] => [
    ...(current.listens ? [{ server: 'web', state: 'running' } as const] : []),
    ...(list.kept?.servers ?? [])
      .filter((each) => !(each === 'web' && current.listens))
      .map((server) => ({ server, state: 'stopped' }) as const),
  ];

  const all = history.steps.map((step) => {
    doing[step]();
    return outcome();
  });

  if (history.late) {
    const { at, meanwhile } = history.late;
    const old = current;

    // A step that changes the sandbox waits while a word of it is written.
    const waits =
      at === 'before the list is written'
        ? meanwhile.findIndex((step) => CHANGES_THE_SANDBOX.includes(step))
        : -1;
    const first = waits === -1 ? meanwhile : meanwhile.slice(0, waits);
    const then = waits === -1 ? [] : meanwhile.slice(waits);
    const before = list.written;
    first.forEach((step) => doing[step]());

    if (list.written === before) {
      leaves(old, 'docs');
      then.forEach((step) => doing[step]());
    } else {
      // It has to read the list again, and what waited goes first.
      then.forEach((step) => doing[step]());
      leaves(old, 'docs');
    }

    all.push(outcome());
  }

  return all;
};

const LEFT: readonly Step[] = ['it leaves web running'];

// The task forgets its servers, and a new sandbox starts and leaves servers of its own.
const ANEW: readonly (readonly Step[])[] = (
  ['the task is finished', 'the task starts over'] as const
).flatMap((forgets) =>
  (['it leaves web running', 'it leaves docs running'] as const).map(
    (leaves) => [forgets, 'a run starts a new sandbox' as const, leaves],
  ),
);

const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 3).flatMap((steps) => [
    ...(steps.length > 0 ? [{ steps, late: null }] : []),
    ...(steps.length === 3 ? [{ steps: [...LEFT, ...steps], late: null }] : []),
  ]),
  ...[[], LEFT].flatMap((steps) =>
    MOMENTS.flatMap((at) =>
      [...sequences(STEPS, 2), ...ANEW].map((meanwhile) => ({
        steps,
        late: { at, meanwhile },
      })),
    ),
  ),
];

const AT = new Date('2026-12-24T10:00:00.000Z');

const TASK = { workspaceId: 'ws_1', key: 'work/task-task_1' };

const RUN = 'run_1';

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
  // A row of its own, as in the database: a change of a loaded one is lost until it is saved.
  const copyOf = ({ sandboxId, workspaceId, ports, version }: SandboxPorts) =>
    SandboxPorts.rehydrate({ sandboxId, workspaceId, ports, version });
  const store = async (ports: SandboxPorts) => {
    stored.set(ports.sandboxId.value, copyOf(ports));
  };

  return {
    find: async (id) => {
      const found = stored.get(id.value);

      return found ? copyOf(found) : null;
    },
    add: store,
    save: store,
    remove: async (ports) => {
      stored.delete(ports.sandboxId.value);
    },
  };
};

// The lock of the database on the row of a sandbox: writes of its servers share it, and a change of it waits for them.
const sandboxLock = () => {
  const settled = (work: Promise<unknown>): Promise<unknown> =>
    work.catch(() => undefined);
  let changes: Promise<unknown> = Promise.resolve();
  const writes: Promise<unknown>[] = [];

  return {
    shared<T>(work: () => Promise<T>): Promise<T> {
      const done = changes.then(work);
      writes.push(settled(done));
      return done;
    },
    alone<T>(work: () => Promise<T>): Promise<T> {
      const done = Promise.all([changes, ...writes]).then(work);
      changes = settled(done);
      return done;
    },
  };
};

const walked = async (history: History): Promise<readonly Outcome[]> => {
  const { sandboxes } = storedSandboxes();
  const kept = storedKeptServers();
  let told = 0;

  for (const write of [kept.add, kept.save, kept.remove]) {
    const writes = write.getMockImplementation();
    write.mockImplementation(async (servers) => {
      await writes?.(servers);
      told += servers
        .pullEvents()
        .filter((event) => event instanceof KeptServersChanged).length;
    });
  }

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
    { of: async () => null, exists: async () => true },
    entriesApart(() => clock.now()).apart,
  );
  const lock = sandboxLock();
  const hooks = {
    beforeItIsHeld: async (): Promise<void> => {},
    whenAChangeWaits: (): void => {},
  };
  const servers = new SandboxServers(
    service,
    sandboxes,
    storedPorts(),
    kept,
    service,
    partial({}),
    {
      inTransaction: async (work) => {
        await hooks.beforeItIsHeld();
        return lock.shared(work);
      },
    },
    clock,
    new Sha256ContentHash(),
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
    hooks.whenAChangeWaits();
    await lock.alone(async () => save?.(sandbox));

    for (const event of sandbox.pullEvents()) {
      for (const each of subscribers) {
        if (each.kinds.includes(event.kind)) {
          await each.handle(event, { id: 'event_1', recordedAt: AT });
        }
      }
    }
  });

  let current = { id: '', token: '' };
  let old: typeof current | null = null;
  let attempt = 0;
  const startsForARun = async (): Promise<void> => {
    old = current.id === '' ? null : current;
    // The next attempt of the same run: another run would wait for its sandbox.
    current = theSandbox(
      await service.holdForRun(
        {
          ...TASK,
          line: 'line_1',
          lineFingerprint: 'fingerprint_1',
          hostId: HOST_ID.value,
          runId: RUN,
          attempt: ++attempt,
        },
        AT,
      ),
    );
  };
  const reports = (from: typeof current, ...listening: readonly Server[]) =>
    servers.report(from.id, from.token, listening.map(portOf));
  const leaves = (from: typeof current, server: Server) =>
    servers.keep(from.id, from.token, [{ ...portOf(server), label: null }]);

  const doing: Record<Step, () => Promise<unknown>> = {
    'a run starts a new sandbox': startsForARun,
    'its run ends': () => service.releaseRun(RUN, AT),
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

  const outcome = async (): Promise<Outcome> => {
    const heard = told;
    told = 0;

    return { shown: await shown(), told: heard };
  };

  await startsForARun();

  const all: Outcome[] = [];

  for (const step of history.steps) {
    await doing[step]();
    all.push(await outcome());
  }

  if (history.late) {
    const { at, meanwhile } = history.late;
    const waiting = [meanwhile];
    const happens = async (): Promise<void> => {
      for (const step of waiting.pop() ?? []) {
        await doing[step]();
      }
    };
    const happening: Promise<void>[] = [];
    const untilAChangeWaits = async (): Promise<void> => {
      const waits = new Promise<void>((resolve) => {
        hooks.whenAChangeWaits = resolve;
      });
      const all = happens();
      happening.push(all);
      await Promise.race([all, waits]);
    };

    if (at === 'before its sandbox is held') {
      hooks.beforeItIsHeld = happens;
    } else {
      // Whichever way the list is written: added, or saved.
      for (const write of [kept.add, kept.save]) {
        const writes = write.getMockImplementation();
        write.mockImplementation(async (servers) => {
          if (waiting.length > 0) {
            await untilAChangeWaits();
          }
          await writes?.(servers);
        });
      }
    }

    await leaves(current, 'docs');
    await Promise.all(happening);

    if (waiting.length > 0) {
      throw new Error('Nothing happened while the servers were kept');
    }

    all.push(await outcome());
  }

  return all;
};

oracleProperty({
  id: 'sandbox-servers',
  law: {
    statement:
      'The page shows the servers that the open sandbox of a task reports as running, and as stopped the ones that a sandbox of the task left running and that do not listen now. A sandbox that closes shows no running server any more. What it left stays as stopped until a newer sandbox says what it leaves, or the task is finished or starts over. A sandbox adds each server that it leaves to its own, latest first, and takes the place of those of an earlier sandbox. A sandbox that closed, or that closes once its run ends, changes nothing with a late word. If it closes while its word is being written, it closes only once that is done, and the word counts. If the list changed meanwhile, it may close first, and then the word changes nothing. A newer sandbox never loses what it left to a word of an older one. Pages that are open hear once of each change of what was left, and not when the same list is left again.',
    authority:
      "sandbox-servers.service.spec.ts: 'keeps nothing for a sandbox that retires', 'holds the sandbox in the transaction that keeps its servers, again after a version conflict', 'keeps nothing for a sandbox with no key, nor for a sandbox that is no longer open', 'leaves what a sandbox kept before when it reports once more after it closed' and 'leaves what a new sandbox kept when a report of the old one is written too late'. started-over-sandbox.e2e-spec.ts: 'keeps the servers of its new sandbox when a report of the old one was still being written as the task started over' and 'keeps no server that the old one reports while the task that starts over is being saved'. kept-servers.aggregate.spec.ts: 'replaces the servers another sandbox of the key kept with the report of the new one', 'puts the latest servers first and names each port once' and 'says the servers changed when it keeps, changes or forgets them'. sandbox-retirement.service.spec.ts: 'forgets the kept servers once the work of a sandbox ends or its sandbox is replaced'.",
    limits:
      'One task with two servers, and labels, titles and commands that never differ. At most three steps, or three after it left a server running. While one word is written, before its sandbox is held or before the list is written, at most two steps, or a task that forgets its servers and a new sandbox that leaves some. The lock on the sandbox is written into the fake; started-over-sandbox.e2e-spec.ts has the real one. When the list changed meanwhile, that a waiting change of the sandbox goes before the second try is the order of the fake: the database may take either. A server shows as running until its sandbox reports again or closes, so for up to about two minutes after its host goes quiet. Whether the new sandbox takes over the servers of the old one is up to its runner. Repositories are in memory, and an event is handled at once. What is counted is the event that a change of the list records, not what a page gets: that this event reaches the pages is in runners.change-notices.ts. The other news of a sandbox that pages hear of, its ports, its drain and its loss, is not counted.',
  },
  owns: [
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.keep',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.report',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.forget',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.forgetKept',
    'src/contexts/runners/application/services/sandbox-servers.service.ts#SandboxServers.serversIn',
    'src/contexts/runners/application/services/sandbox-retirement.service.ts#SandboxRetirement.retire',
    'src/contexts/runners/application/services/sandbox-retirement.service.ts#SandboxRetirement.replace',
    'src/contexts/runners/domain/aggregates/kept-servers.aggregate.ts#KeptServers.first',
    'src/contexts/runners/domain/aggregates/kept-servers.aggregate.ts#KeptServers.keep',
    'src/contexts/runners/domain/aggregates/kept-servers.aggregate.ts#KeptServers.forget',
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
      'what the page shows after each step, and whether it hears of it',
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
      law: 'what the page shows after each step, and whether it hears of it',
      history: { enumerated: 0 },
      corrupt: saying('shown', [
        { shown: [{ server: 'web', state: 'running' }], told: 0 },
      ]),
    },
    {
      name: 'the servers of the new sandbox vanish with a late word of the old one',
      law: 'what the page shows after each step, and whether it hears of it',
      history: {
        enumerated:
          'it leaves web running; it leaves docs running, and before the list is written: the task starts over, a run starts a new sandbox, it leaves web running',
      },
      corrupt: saying('shown', [
        { shown: [{ server: 'web', state: 'stopped' }], told: 1 },
        { shown: [], told: 2 },
      ]),
    },
    {
      name: 'nobody hears of the server that it left',
      law: 'what the page shows after each step, and whether it hears of it',
      history: { enumerated: 'it leaves web running' },
      corrupt: saying('shown', [
        { shown: [{ server: 'web', state: 'stopped' }], told: 0 },
      ]),
    },
  ],
});
