// Which sandbox a claimed run gets, whatever else happens to that sandbox, its key and its host meanwhile.
//
//   another run of the same key is claimed at the same time   // → one of the two gets a sandbox, the other waits
//   word that its attempt before left comes late, or twice    // → it keeps the sandbox of this attempt
//   the idle sandbox it enters drains just before             // → it is refused, and nothing holds it
//   another run of its task works on a host that went offline  // → it gets a sandbox of its own, and that one closes
import { reviseSandbox } from '@runners/application/services/sandbox-revisions';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import {
  aHost,
  HOST_ID,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  aSandbox,
  aWarmSandboxOn,
  DRAIN_POLICY,
  GRACE_MS,
  sandboxTokens,
  storedSandboxes,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { SandboxVersionConflictError } from '@runners/domain/exceptions/sandbox-version-conflict.error';
import { UnknownHostError } from '@runners/domain/exceptions/unknown-host.error';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxLeases } from '@runs/application/services/sandbox-leases.service';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen } from './histories';

// What there is when Spotlight picks the sandbox of the run.
const STARTS = [
  'nothing',
  'a requested sandbox of its task',
  'an idle sandbox of its task on its host',
  'an idle sandbox of its task on a host that went offline',
  'a warm sandbox of its line on its host',
  'the sandbox of its attempt before, on a host that went offline',
  'the sandbox another run of its task works in, on a host that went offline',
  'the sandbox another run of its task works in, on another host',
] as const;

type Start = (typeof STARTS)[number];

const WORKED_IN_ELSEWHERE: Start =
  'the sandbox another run of its task works in, on another host';

const HAPPENINGS = [
  'nothing else',
  'another run of the task is claimed on another host',
  'another run enters the same sandbox',
  'an editor opens the task',
  'another host starts the requested sandbox',
  'the clean-up runs',
  'a queued run needs a slot of the host',
  'the task is finished',
  'the task is finished and goes on',
  'the host stops',
  'the host loses its sandboxes',
  'the host signs off',
  'the task starts over',
] as const;

type Happening = (typeof HAPPENINGS)[number];

// After these, the sandbox of a run may close while the run holds it.
const ENDING: readonly Happening[] = [
  'the host loses its sandboxes',
  'the host signs off',
  'the task starts over',
];

// These can take the sandbox that a run is about to enter. A warm one belongs to no task yet, so what happens to the task leaves it alone, until an editor has a sandbox of its own opened for the task.
const TAKING: Readonly<Record<'idle' | 'warm', readonly Happening[]>> = {
  idle: [
    'another run of the task is claimed on another host',
    'another run enters the same sandbox',
    'the clean-up runs',
    'a queued run needs a slot of the host',
    'the task is finished',
    'the task is finished and goes on',
    'the host stops',
    ...ENDING,
  ],
  warm: [
    'another run of the task is claimed on another host',
    'another run enters the same sandbox',
    'an editor opens the task',
    'a queued run needs a slot of the host',
    'the host stops',
    'the host loses its sandboxes',
    'the host signs off',
  ],
};

// A run that gets a sandbox of its own waits only for another run of its task, or for another host.
const HINDERING: readonly Happening[] = [
  'another run of the task is claimed on another host',
  'the host signs off',
];

// Picking a sandbox takes at most eight calls of its stores when nothing meets it; the last step is after all of them.
const STEPS = 9;

const STEP_NUMBERS = Array.from({ length: STEPS }, (_, at) => at + 1);

interface History {
  readonly start: Start;
  readonly happening: Happening;
  // The step before which it starts, and the one before which it goes on to save.
  readonly begins: number;
  readonly saves: number;
  // The step before which Spotlight hears that the attempt before left its runner. It hears it again at the end.
  readonly heard: number;
}

const HISTORIES: readonly History[] = STARTS.flatMap((start) =>
  HAPPENINGS.flatMap((happening) =>
    STEP_NUMBERS.flatMap((begins) =>
      STEP_NUMBERS.filter((saves) => saves >= begins).flatMap((saves) =>
        (start ===
        'the sandbox of its attempt before, on a host that went offline'
          ? [1, 4, 6, STEPS]
          : [STEPS]
        ).map((heard) => ({ start, happening, begins, saves, heard })),
      ),
    ),
  ),
);

const at = (ms: number): Date =>
  new Date(Date.parse('2026-12-24T10:00:00Z') + ms);

const CLAIMED_AT = at(200);
const MUCH_LATER = at(GRACE_MS + 60_000);
const IDLE_SINCE = at(-GRACE_MS);

const OTHER = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDF');
const OFFLINE = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDG');
const WORKSPACE = WorkspaceId.of('ws_1');
const TASK = SandboxKey.of('task-task_1');
const FIRST = SandboxId.of('sandbox_first');

const RUN = 'run_1';
const RIVAL = 'run_2';
// The run that works in the sandbox of the task before Spotlight picks one.
const BEFORE = 'run_3';

const ATTEMPT_BEFORE = 1;
const ATTEMPT = 2;

const runOn = (runId: string, key: string, host: HostId) => ({
  workspaceId: WORKSPACE.value,
  key,
  line: 'line_1',
  lineFingerprint: 'fingerprint_1',
  hostId: host.value,
  runId,
  attempt: ATTEMPT,
});

const firstOf = (start: Start): Sandbox | null => {
  const onHost = (hostId: HostId, runId: string) =>
    aSandbox({
      id: FIRST.value,
      workspaceId: WORKSPACE,
      key: TASK.value,
      hostId,
      runId,
      attempt: ATTEMPT_BEFORE,
      at: at(-GRACE_MS - 60_000),
    });

  switch (start) {
    case 'nothing':
      return null;
    case 'a requested sandbox of its task':
      return Sandbox.request({
        id: FIRST,
        workspaceId: WORKSPACE,
        key: TASK,
        at: at(-1_000),
      });
    case 'an idle sandbox of its task on its host':
      return onHost(HOST_ID, 'run_0').releaseRun(RunId.of('run_0'), IDLE_SINCE);
    case 'an idle sandbox of its task on a host that went offline':
      return onHost(OFFLINE, 'run_0').releaseRun(RunId.of('run_0'), IDLE_SINCE);
    case 'a warm sandbox of its line on its host':
      return aWarmSandboxOn(
        aHost({ at: at(-1_000), sandboxes: [FIRST.value] }),
        FIRST.value,
      );
    case 'the sandbox of its attempt before, on a host that went offline':
      return onHost(OFFLINE, RUN);
    case 'the sandbox another run of its task works in, on a host that went offline':
      return onHost(OFFLINE, BEFORE);
    case 'the sandbox another run of its task works in, on another host':
      return onHost(OTHER, BEFORE);
  }
};

const signal = () => {
  let give = (): void => undefined;
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });

  return { give: () => give(), given };
};

// Something that waits before its first write until it is told to go on.
const pausing = (work: (beforeWrite: () => Promise<void>) => Promise<void>) => {
  const reached = signal();
  const resumed = signal();
  let done: Promise<void> | null = null;

  return {
    begin: async (): Promise<void> => {
      done = work(async () => {
        reached.give();
        await resumed.given;
      });
      await Promise.race([done, reached.given]);
    },
    finish: async (): Promise<void> => {
      resumed.give();
      await done;
    },
  };
};

const run = async (
  { start, happening, begins, saves, heard }: History,
  observe: Observe,
): Promise<void> => {
  const first = firstOf(start);
  const { stored, sandboxes, placements } = storedSandboxes(
    { silentHosts: () => [OFFLINE.value] },
    ...(first ? [first] : []),
  );
  const { stored: machines, hosts } = storedHosts(
    aHost({ at: at(-1_000), sandboxes: [FIRST.value] }),
    aHost({ id: OTHER, at: at(-1_000), sandboxes: [FIRST.value] }),
    aHost({ id: OFFLINE, at: at(-GRACE_MS), sandboxes: [FIRST.value] }),
  );
  const clock = { now: CLAIMED_AT };
  const shared: string[] = [];
  let made = 0;

  // Whatever was written, a key has one open sandbox and a sandbox one run.
  const looked = (): void => {
    const all = [...stored.values()];
    const open = all.filter((each) => each.isOpen && each.key?.equals(TASK));

    if (open.length > 1) {
      shared.push(`${open.length} open sandboxes of one task`);
    }
    for (const each of all) {
      if (each.isOpen && each.leases.filter((one) => one.isForRun).length > 1) {
        shared.push('one sandbox for two runs');
      }
    }
  };
  const nothing = async (): Promise<void> => undefined;
  const servingWith = (
    before: () => Promise<void>,
    beforeWrite: () => Promise<void>,
  ): { service: Sandboxes; own: SandboxRepository } => {
    const own: SandboxRepository = {
      ...sandboxes,
      find: async (id) => (await before(), sandboxes.find(id)),
      openFor: async (workspace, key) => (
        await before(),
        sandboxes.openFor(workspace, key)
      ),
      add: async (added) => {
        await before();
        await beforeWrite();
        await sandboxes.add(added);
        looked();
      },
      save: async (saved) => {
        await before();
        await beforeWrite();
        await sandboxes.save(saved);
        looked();
      },
    };
    const ownHosts: RunnerHostRepository = {
      ...hosts,
      find: async (id) => (await before(), hosts.find(id)),
    };

    return {
      own,
      service: new Sandboxes(
        own,
        ownHosts,
        placements,
        DRAIN_POLICY,
        { generate: () => `sandbox_${++made}` },
        sandboxTokens(),
        { now: () => clock.now, sleep: nothing },
        partial<LoggerPort>({ info: () => undefined }),
        { of: async () => null, exists: async () => true },
        entriesApart(() => clock.now).apart,
      ),
    };
  };

  // As a claim gets it: into the sandbox its host offers, or a sandbox of its own.
  const claimed = async (
    service: Sandboxes,
    runId: string,
    host: HostId,
    into: SandboxId | null,
    key = TASK.value,
  ): Promise<string | null> => {
    const wanted = runOn(runId, key, host);

    try {
      if (!into) {
        return (await service.holdForRun(wanted, clock.now))?.id ?? null;
      }

      const taking = await service.takingRuns(into.value, host.value);

      if (!taking) {
        return null;
      }

      const held =
        'warmFor' in taking
          ? await service.adoptForRun(taking.id, wanted, clock.now)
          : await service.holdInSandbox(taking.id, wanted, clock.now);

      return held ? taking.id : null;
    } catch (error) {
      if (
        error instanceof SandboxVersionConflictError ||
        error instanceof UnknownHostError
      ) {
        return null;
      }
      throw error;
    }
  };
  const rival: { asked: boolean; got: string | null } = {
    asked: false,
    got: null,
  };
  const enters =
    start === 'an idle sandbox of its task on its host' ||
    start === 'a warm sandbox of its line on its host'
      ? FIRST
      : null;

  const doing: Record<
    Happening,
    (service: Sandboxes, own: SandboxRepository) => Promise<unknown>
  > = {
    'nothing else': nothing,
    'another run of the task is claimed on another host': async (service) => {
      rival.asked = true;
      rival.got = await claimed(service, RIVAL, OTHER, null);
    },
    'another run enters the same sandbox': async (service) => {
      rival.asked = enters !== null;
      rival.got =
        enters &&
        (await claimed(
          service,
          RIVAL,
          HOST_ID,
          enters,
          // A warm sandbox takes the first run of any task of its line.
          first?.isWarm ? 'task-task_2' : TASK.value,
        ));
    },
    'an editor opens the task': (service) =>
      service.open(WORKSPACE.value, TASK.value, clock.now),
    'another host starts the requested sandbox': (service) =>
      service.startRequested(FIRST.value, OTHER.value, clock.now),
    'the clean-up runs': (service) => service.drainIdle(clock.now),
    'a queued run needs a slot of the host': async (_service, own) => {
      const host = await hosts.find(HOST_ID);

      for (const each of await own.liveOn(HOST_ID)) {
        if (host) {
          await reviseSandbox(own, each, (sandbox) =>
            sandbox.drainedForQueuedRun(host, clock.now),
          );
        }
      }
    },
    'the task is finished': (service) =>
      service.retire(WORKSPACE.value, TASK.value),
    'the task is finished and goes on': async (service) => {
      await service.retire(WORKSPACE.value, TASK.value);
      await service.keepOpen(WORKSPACE.value, TASK.value);
    },
    'the host stops': async (service) => {
      machines.set(
        HOST_ID.value,
        aHost({ at: clock.now, sandboxes: [FIRST.value], stopping: true }),
      );
      await service.drainWarmOn(HOST_ID);
    },
    'the host loses its sandboxes': (service) =>
      service.loseAllOn(HOST_ID, clock.now),
    'the host signs off': async (service) => {
      await service.loseAllOn(HOST_ID, clock.now);
      machines.delete(HOST_ID.value);
    },
    'the task starts over': (service) =>
      service.replace(WORKSPACE.value, TASK.value),
  };
  const other = pausing(async (beforeWrite) => {
    const { service, own } = servingWith(nothing, beforeWrite);

    await doing[happening](service, own);
  });
  const quiet = servingWith(nothing, nothing).service;
  const leases = new SandboxLeases(quiet, partial({}), {
    now: () => clock.now,
    sleep: nothing,
  });
  const hears = (): Promise<void> =>
    leases.runLeft(RunId.of(RUN), ATTEMPT_BEFORE);
  const happenings: readonly (readonly [number, () => Promise<void>])[] = [
    [heard, hears],
    [begins, other.begin],
    [saves, other.finish],
  ];
  const happen = async (when: (step: number) => boolean): Promise<void> => {
    for (const [step, what] of happenings) {
      if (when(step)) {
        await what();
      }
    }
  };
  let step = 0;
  const before = async (): Promise<void> => {
    step += 1;
    await happen((each) => each === step);
  };

  const got = await claimed(
    servingWith(before, nothing).service,
    RUN,
    HOST_ID,
    enters,
  );
  const taken = step;

  await happen((each) => each > taken);
  await hears();
  looked();

  const holding = (runId: string): readonly string[] =>
    [...stored.values()]
      .filter((each) => each.isLive && each.holdsRun(RunId.of(runId)))
      .map((each) => each.id.value);
  // The host goes on and reports what it runs, and the clean-up comes round when an idle sandbox is due to drain.
  const goesOn = async (): Promise<void> => {
    clock.now = MUCH_LATER;
    for (const [id, machine] of machines) {
      if (id !== OFFLINE.value) {
        machines.set(
          id,
          aHost({
            id: machine.id,
            at: clock.now,
            stopping: machine.isStopping,
            sandboxes: [...stored.values()]
              .filter((each) => each.isLive && each.isOn(machine.id))
              .map((each) => each.id.value),
          }),
        );
      }
    }
    await quiet.drainIdle(clock.now);
  };
  // What became of a run that asked for a sandbox on the host.
  const outcomeOf = (
    runId: string,
    given: string | null,
    host: HostId,
  ): string => {
    const held = holding(runId);

    if (given === null) {
      return held.length === 0 ? 'refused' : 'refused, and holds one';
    }

    const sandbox = stored.get(given);

    if (!sandbox?.isOpen) {
      return 'its sandbox closed';
    }

    return held.length === 1 && held[0] === given && sandbox.isOn(host)
      ? 'works in its sandbox'
      : `was given ${given}, and holds ${held.join(' and ') || 'none'}`;
  };

  // What it left is free at once, not only once its host counts as lost.
  observe(
    'left behind',
    holding(RUN).filter((each) => each !== got),
  );
  await goesOn();
  observe('sharing', shared);
  observe('the run', outcomeOf(RUN, got, HOST_ID));
  observe(
    'the run before',
    start === WORKED_IN_ELSEWHERE
      ? outcomeOf(BEFORE, FIRST.value, OTHER)
      : 'none',
  );
  observe(
    'the other run',
    rival.asked
      ? outcomeOf(
          RIVAL,
          rival.got,
          happening === 'another run enters the same sandbox' ? HOST_ID : OTHER,
        )
      : 'none',
  );
  observe(
    'nobody got one',
    rival.asked &&
      got === null &&
      rival.got === null &&
      start !== WORKED_IN_ELSEWHERE,
  );

  // Word that this attempt left frees what it holds, whatever the clock of the server that hears it says.
  clock.now = at(-GRACE_MS);
  await leases.runLeft(RunId.of(RUN), ATTEMPT);
  observe('after it left', holding(RUN));
};

const WORKS = 'works in its sandbox';

const STARTS_OVER: Happening = 'the task starts over';

const refusing = (start: Start): readonly Happening[] => {
  if (start === WORKED_IN_ELSEWHERE) {
    return HAPPENINGS;
  }

  if (start === 'an idle sandbox of its task on its host') {
    return TAKING.idle;
  }

  return start === 'a warm sandbox of its line on its host'
    ? TAKING.warm
    : HINDERING;
};

// Another run that works for the task on a host that is there keeps every other run waiting, until the task starts over.
const endingsOf = ({ start, happening }: History): readonly string[] => [
  ...(start === WORKED_IN_ELSEWHERE && happening !== STARTS_OVER
    ? []
    : [WORKS]),
  ...(refusing(start).includes(happening) ? ['refused'] : []),
  ...(ENDING.includes(happening) ? ['its sandbox closed'] : []),
];

const outside = (value: unknown, allowed: readonly string[]): unknown =>
  allowed.some((each) => each === value) ? 'as allowed' : value;

oracleProperty({
  id: 'sandbox-for-run',
  law: {
    statement:
      'A task has at most one open sandbox, and a sandbox at most one run, whatever happens at the same time. A run that gets a sandbox is held by that one alone, on the host that claimed it, and keeps it for as long as it works: no other run, clean-up, finished task, stopping host or late word of its attempt before takes it away. Only three things do: its host is lost, its task starts over, or its host is offline when another run of the task asks for a sandbox. While its host is there, that other run waits. A run that is refused holds none. Word that an attempt left frees what that attempt holds, whatever the clocks of the servers say. Of two runs that want the same one at once, one gets it.',
    authority:
      "sandboxes.service.spec.ts: 'starts a sandbox for a run on the host that claimed it, held by the run', 'leaves the sandbox of a key to the run that works in it, until its host is offline' and 'keeps the new sandbox of a run that is back when it hears late, or twice, that the attempt before left'. claim-host-work.handler.spec.ts: 'puts the run back and releases the runner when the sandbox for the claimed run cannot be held'.",
    limits:
      'One run, one other happening whose first write can wait, and the late word. Two runs of one task at once are possible only for runs whose requester takes several at a time; tasks and chats take one. A hold taken by a server from before holds knew their attempt, or saved by one since, is not here: any word that an attempt of its run left frees it, as it did before. Whether a host is offline goes by the clock of the server that asks. A run on a host that stops keeps its sandbox: whether it ends in time is for the host. Not here: a sandbox drained because its image is older or its place does not fit, a run that ends before its sandbox is held, and whether a refused run goes back to the queue, which claim-host-work.handler.spec.ts has. The stores are those of the fakes.',
  },
  owns: [
    'src/contexts/runners/application/services/sandboxes.service.ts#Sandboxes.holdForRun',
    'src/contexts/runners/application/services/sandboxes.service.ts#Sandboxes.heldIn',
    'src/contexts/runners/application/services/sandboxes.service.ts#Sandboxes.takingRuns',
    'src/contexts/runners/application/services/sandboxes.service.ts#Sandboxes.releaseRun',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.isKeptFrom',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.releaseRun',
    'src/contexts/runners/domain/value-objects/sandbox-lease.vo.ts#SandboxLease.isOfLaterAttemptThan',
    'src/contexts/runs/application/services/sandbox-leases.service.ts#SandboxLeases.runLeft',
  ],
  histories: HISTORIES,
  label: ({ start, happening, begins, saves, heard }) =>
    `${start}; ${happening} from step ${begins} to ${saves}; the attempt before is heard of at ${heard}`,
  resolve: (history) => history,
  model: endingsOf,
  driver: noting(run),
  check: (history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'sharing',
      'one open sandbox per task, and one run per sandbox',
      seen(observations, 'sharing'),
      [],
    ) ??
    differs(
      'the run',
      'the run works in the sandbox it was given, or was refused with none',
      outside(seen(observations, 'the run'), expected),
      'as allowed',
    ) ??
    differs(
      'left behind',
      'the run holds no sandbox but its own',
      seen(observations, 'left behind'),
      [],
    ) ??
    differs(
      'the other run',
      'so does the other run',
      outside(seen(observations, 'the other run'), ['none', WORKS, 'refused']),
      'as allowed',
    ) ??
    differs(
      'the run before',
      'so does the run that works there already',
      outside(seen(observations, 'the run before'), [
        'none',
        WORKS,
        ...(history.happening === STARTS_OVER ? ['its sandbox closed'] : []),
      ]),
      'as allowed',
    ) ??
    differs(
      'after it left',
      'word that this attempt left frees its sandbox',
      seen(observations, 'after it left'),
      [],
    ) ??
    differs(
      'nobody got one',
      'one of two runs gets the sandbox',
      seen(observations, 'nobody got one'),
      false,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a task has two open sandboxes',
      law: 'one open sandbox per task, and one run per sandbox',
      history: { enumerated: 1 },
      corrupt: saying('sharing', ['2 open sandboxes of one task']),
    },
    {
      name: 'its sandbox closes with the run in it',
      law: 'the run works in the sandbox it was given, or was refused with none',
      history: { enumerated: 1 },
      corrupt: saying('the run', 'its sandbox closed'),
    },
    {
      name: 'the sandbox of its attempt before stays held',
      law: 'the run holds no sandbox but its own',
      history: { enumerated: 1 },
      corrupt: saying('left behind', [FIRST.value]),
    },
    {
      name: 'the other run loses its sandbox',
      law: 'so does the other run',
      history: { enumerated: 1 },
      corrupt: saying('the other run', 'its sandbox closed'),
    },
    {
      name: 'the run that works there already loses its sandbox',
      law: 'so does the run that works there already',
      history: { enumerated: 1 },
      corrupt: saying('the run before', 'its sandbox closed'),
    },
    {
      name: 'the sandbox stays held for good',
      law: 'word that this attempt left frees its sandbox',
      history: { enumerated: 1 },
      corrupt: saying('after it left', [FIRST.value]),
    },
    {
      name: 'both runs are refused',
      law: 'one of two runs gets the sandbox',
      history: { enumerated: 1 },
      corrupt: saying('nobody got one', true),
    },
  ],
});
