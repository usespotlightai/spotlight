// What stays open for a person whose access changes while things are open: an editor and a forward into the sandbox of a task,
// an editor in their own chat, and the streams of a run of each.
//
//   they leave the team, a minute passes    // → the editor and the forward of the task close, the rest stays
//   they are suspended, a minute passes    // → everything closes, and nothing opens again
//   they are suspended, they are back, a minute passes    // → everything stays
//   only their session can be read, their session ends, a minute passes    // → everything closes: one no is enough
//   the database goes, they are suspended, a minute passes    // → everything stays; after some minutes it closes
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';

import type { SessionReaderPort } from '@identity/application/ports/session-reader.port';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import type { TeamRepository } from '@identity/domain/repositories/team.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import { TeamName } from '@identity/domain/value-objects/team-name.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { AccessRechecks } from '@platform/access/access-rechecks';
import type { EditorSessionsPort } from '@runners/application/ports/editor-sessions.port';
import type { ForwardSessionsPort } from '@runners/application/ports/forward-sessions.port';
import { SandboxVisitors } from '@runners/application/services/sandbox-visitors.service';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { EditorSession } from '@runners/presentation/websocket/editor-session';
import { ForwardLease } from '@runners/presentation/websocket/forward-lease';
import { ForwardStream } from '@runners/presentation/websocket/forward-stream';
import { SandboxDoors } from '@runners/presentation/websocket/sandbox-doors';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { RunJournalEntryReaderPort } from '@runs/application/ports/run-journal-entry-reader.port';
import { RunViewing } from '@runs/application/services/run-viewing.service';
import { WatchRunStream } from '@runs/application/services/watch-run-stream.service';
import { InMemoryRunStream } from '@runs/infrastructure/streaming/in-memory-run-stream';
import { RunStreamController } from '@runs/presentation/http/controllers/run-stream.controller';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import { RunAccess } from '@work/application/services/run-access.service';
import { WorkAccess } from '@work/application/services/work-access.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { WorkingCopyTargets } from '@work/application/services/working-copy-targets.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { vi } from 'vitest';
import type { WebSocket } from 'ws';

import { noting, saying, seen } from './histories';
import { QUIET } from './live-stream-in-memory';

const MINUTE = 60_000;

// ---- Histories ----

const STEPS = [
  'they are suspended',
  'they are back',
  'they leave the team',
  'they join the team',
  'they become an admin',
  'they become a member',
  'their session ends',
  'the database goes',
  'only their session can be read',
  'only their access can be read',
  'the database is back',
  'a minute passes',
  'six minutes pass',
] as const;

type Step = (typeof STEPS)[number];

interface Standing {
  readonly suspended: boolean;
  readonly inTeam: boolean;
  readonly admin: boolean;
  readonly signedIn: boolean;
  // Which of the two questions has an answer: who they are, and what they may have.
  readonly answers: 'both' | 'session' | 'access' | 'none';
}

const START: Standing = {
  suspended: false,
  inTeam: true,
  admin: false,
  signedIn: true,
  answers: 'both',
};

// What is so after a step, or null where the step changes nothing or cannot happen.
const NEXT: Readonly<Record<Step, (from: Standing) => Standing | null>> = {
  'they are suspended': (from) =>
    from.suspended ? null : { ...from, suspended: true },
  'they are back': (from) =>
    from.suspended ? { ...from, suspended: false } : null,
  'they leave the team': (from) =>
    from.inTeam ? { ...from, inTeam: false } : null,
  'they join the team': (from) =>
    from.inTeam || from.suspended ? null : { ...from, inTeam: true },
  // The role of a suspended member cannot change.
  'they become an admin': (from) =>
    from.admin || from.suspended ? null : { ...from, admin: true },
  'they become a member': (from) =>
    from.admin && !from.suspended ? { ...from, admin: false } : null,
  'their session ends': (from) =>
    from.signedIn ? { ...from, signedIn: false } : null,
  'the database goes': (from) =>
    from.answers === 'none' ? null : { ...from, answers: 'none' },
  'only their session can be read': (from) =>
    from.answers === 'session' ? null : { ...from, answers: 'session' },
  'only their access can be read': (from) =>
    from.answers === 'access' ? null : { ...from, answers: 'access' },
  'the database is back': (from) =>
    from.answers === 'both' ? null : { ...from, answers: 'both' },
  'a minute passes': (from) => from,
  'six minutes pass': (from) => from,
};

const walks = (most: number, from: Standing = START): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...STEPS.flatMap((step) => {
          const next = NEXT[step](from);

          return next === null
            ? []
            : walks(most - 1, next).map((rest) => [step, ...rest]);
        }),
      ];

const HISTORIES = walks(4);

// ---- The table ----

const THINGS = [
  'editor of the task',
  'forward of the task',
  'editor of the chat',
  'run of the task',
  'run of the chat',
] as const;

type Thing = (typeof THINGS)[number];

// Who may have what, by hand. The chat is their own.
const TABLE: Readonly<
  Record<
    | 'suspended'
    | 'in the team'
    | 'admin outside the team'
    | 'member outside the team',
    readonly Thing[]
  >
> = {
  suspended: [],
  'in the team': THINGS,
  'admin outside the team': THINGS,
  'member outside the team': [
    'editor of the chat',
    'run of the task',
    'run of the chat',
  ],
};

const allowed = ({ suspended, inTeam, admin }: Standing): readonly Thing[] => {
  if (suspended) {
    return TABLE.suspended;
  }
  if (inTeam) {
    return TABLE['in the team'];
  }

  return admin
    ? TABLE['admin outside the team']
    : TABLE['member outside the team'];
};

interface Expected {
  // What is open after each step.
  readonly open: readonly (readonly string[])[];
  readonly others: readonly boolean[];
  // What opens when they try at the end.
  readonly opens: readonly string[];
}

const model = (steps: readonly Step[]): Expected => {
  let standing = START;
  let open: readonly Thing[] = THINGS;
  let others = true;
  const after = { open: [] as (readonly string[])[], others: [] as boolean[] };

  for (const step of steps) {
    standing = NEXT[step](standing) ?? standing;

    if (step === 'a minute passes' || step === 'six minutes pass') {
      const { answers, signedIn } = standing;

      // A no counts, also when the other question has no answer.
      if ((answers === 'both' || answers === 'session') && !signedIn) {
        open = [];
      }
      if (answers === 'both' || answers === 'access') {
        const may = allowed(standing);
        open = open.filter((each) => may.includes(each));
      }
      if (answers !== 'both' && step === 'six minutes pass') {
        open = [];
        others = false;
      }
    }

    after.open.push(open);
    after.others.push(others);
  }

  return {
    ...after,
    opens:
      standing.answers === 'both' || standing.answers === 'access'
        ? allowed(standing).filter((each) => each.startsWith('editor'))
        : [],
  };
};

// ---- The world ----

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const ADA = UserId.of('user_ada');
const BEA = UserId.of('user_bea');
const TASK = TaskId.of('7b1f4d52-6a8e-4c1d-9a53-1f0b7c2d3e4f');
const CHAT = ChatId.of('2c9d8e71-5b3a-4f60-8d12-6e7f8a9b0c1d');
const TASK_RUN = RunId.of('run_task');
const CHAT_RUN = RunId.of('run_chat');
const KEYS: Readonly<Record<string, string>> = {
  sandbox_task: WorkRequesters.taskWorkingCopyKey(TASK),
  sandbox_chat: WorkRequesters.chatWorkingCopyKey(CHAT),
};

const teamWith = (members: readonly UserId[]): Team =>
  Team.rehydrate({
    id: TEAM,
    workspaceId: WORKSPACE,
    key: TeamKey.of('web'),
    name: TeamName.of('Web'),
    origin: 'configuration',
    members,
    version: 0,
  });

// Ada owns the workspace. Bea is the person whose access changes.
class World {
  workspace = Workspace.rehydrate({
    id: WORKSPACE,
    name: WorkspaceName.of('Acme'),
    slug: WorkspaceSlug.of('acme'),
    members: [
      { userId: ADA, role: WorkspaceRole.owner, suspendedAt: null },
      { userId: BEA, role: WorkspaceRole.member, suspendedAt: null },
    ],
    version: 0,
  });
  team = teamWith([ADA, BEA]);
  signedIn = true;
  sessionsAnswer = true;
  accessAnswers = true;

  read<T>(what: () => T, answers = this.accessAnswers): Promise<T> {
    return answers
      ? Promise.resolve(what())
      : Promise.reject(new Error('the database is gone'));
  }

  step(step: Step): void {
    const now = new Date();

    switch (step) {
      case 'they are suspended':
        this.workspace = this.workspace.suspend(BEA, ADA, now);
        break;
      case 'they are back':
        this.workspace = this.workspace.unsuspend(BEA, ADA, now);
        break;
      case 'they leave the team':
        this.team = teamWith([ADA]);
        break;
      case 'they join the team':
        this.team = this.team.join(BEA, this.workspace);
        break;
      case 'they become an admin':
        this.workspace = this.workspace.changeRole(
          BEA,
          WorkspaceRole.admin,
          ADA,
        );
        break;
      case 'they become a member':
        this.workspace = this.workspace.changeRole(
          BEA,
          WorkspaceRole.member,
          ADA,
        );
        break;
      case 'their session ends':
        this.signedIn = false;
        break;
      case 'the database goes':
        this.sessionsAnswer = false;
        this.accessAnswers = false;
        break;
      case 'only their session can be read':
        this.sessionsAnswer = true;
        this.accessAnswers = false;
        break;
      case 'only their access can be read':
        this.sessionsAnswer = false;
        this.accessAnswers = true;
        break;
      case 'the database is back':
        this.sessionsAnswer = true;
        this.accessAnswers = true;
        break;
      case 'a minute passes':
      case 'six minutes pass':
        break;
    }
  }
}

const sessionsIn = (world: World): SessionReaderPort => ({
  read: ({ cookie }) =>
    world.read(
      () =>
        typeof cookie === 'string' && (cookie !== BEA.value || world.signedIn)
          ? { id: cookie, email: `${cookie}@example.com`, name: cookie }
          : null,
      world.sessionsAnswer,
    ),
  readBearer: async () => null,
});

const workIn = (world: World) => {
  const reads = (person: UserId): boolean =>
    world.workspace.permissionsFor(PersonPrincipal.of(person)).reads;
  const access = new WorkspaceAccess(
    {
      rolesOf: (person, workspaces) =>
        world.read(() => {
          const role = world.workspace.roleOf(person);

          return new Map(
            role && reads(person)
              ? workspaces.map((each) => [each.value, role.value] as const)
              : [],
          );
        }),
    },
    partial<WorkspaceRepository>({
      find: () => world.read(() => world.workspace),
    }),
    partial<TeamRepository>({ find: () => world.read(() => world.team) }),
  );
  const work = new WorkAccess(
    access,
    partial<WorkspaceReaderPort>({
      findTeamForViewer: (teamId, person) =>
        world.read(() =>
          reads(person)
            ? {
                workspaceId: WORKSPACE,
                teamId,
                teamKey: 'web',
                slug: 'acme',
                origin: 'configuration',
              }
            : null,
        ),
    }),
    partial({}),
    partial({}),
  );
  const chat = {
    startedBy: BEA,
    scope: ChatScope.private(AgentId.of('agent_juno')),
    teamId: TEAM,
    workspaceId: WORKSPACE,
  };
  const targets = new WorkingCopyTargets(
    {
      workspaceOf: () => world.read(() => WORKSPACE),
      teamOf: () => world.read(() => TEAM),
    },
    partial<ChatRepository>({
      find: () => world.read(() => partial<Chat>(chat)),
    }),
    work,
  );
  const runs = new RunViewing(
    {
      of: ([runId]) =>
        world.read(() => [
          partial<RunFacts>({
            runId,
            workspaceId: WORKSPACE,
            attempt: 1,
            requester: runId.equals(TASK_RUN)
              ? WorkRequesters.task(TASK, TaskRevision.of(0), TEAM)
              : WorkRequesters.chat(CHAT, TEAM),
            policy: WorkRequesters.taskPolicy,
          }),
        ]),
    },
    access,
  );
  runs.register(
    new RunAccess(
      partial<ChatReaderPort>({ ownershipOf: () => world.read(() => chat) }),
      work,
    ),
  );

  return { targets, runs };
};

// As much of a socket as a stream over it needs. The other side answers a close at once.
class Socket extends EventEmitter {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 3;
  readyState = 1;
  readonly isPaused = false;

  close(): void {
    this.terminate();
  }

  terminate(): void {
    if (this.readyState !== this.CLOSED) {
      this.readyState = this.CLOSED;
      this.emit('close');
    }
  }

  ping(): void {}
  resume(): void {}
  pause(): void {}
}

const asWebSocket = (socket: Socket): WebSocket =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  socket as unknown as WebSocket;

const OPEN = { open: true, ready: true };

const requestOf = (person: UserId): IncomingMessage =>
  partial<IncomingMessage>({ headers: { cookie: person.value } });

const driver = async (
  steps: readonly Step[],
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  vi.useFakeTimers({
    toFake: [
      'Date',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
    ],
    now: new Date('2026-12-25T09:00:00.000Z'),
  });

  const world = new World();
  const { targets, runs } = workIn(world);
  const sessions = sessionsIn(world);
  const rechecks = new AccessRechecks(QUIET);
  const doors = new SandboxDoors(
    new SandboxVisitors(
      partial<SandboxRepository>({
        find: (id) =>
          world.read(() =>
            partial<Sandbox>({
              workspaceId: WORKSPACE,
              key: SandboxKey.of(KEYS[id.value] ?? ''),
            }),
          ),
      }),
      targets,
    ),
    sessions,
    rechecks,
  );
  const open = new Map<string, boolean>();
  const ends: (() => void)[] = [];

  // The sandbox itself stays open, and its lease can always be renewed.
  const editor = (name: string, person: UserId, sandboxId: string): void => {
    const socket = new Socket();
    const session = new EditorSession(
      asWebSocket(socket),
      { sandboxId, holder: name },
      partial<EditorSessionsPort>({
        renewEvery: () => 30_000,
        stateOf: async () => OPEN,
        stream: async () => new PassThrough(),
        renew: async () => OPEN,
        reattach: async () => OPEN,
        release: async () => undefined,
      }),
      doors.visit(requestOf(person), person.value, sandboxId),
      QUIET,
    );
    open.set(name, true);
    void session.run().finally(() => open.set(name, false));
    ends.push(() => socket.terminate());
  };
  const forward = (name: string, person: UserId, sandboxId: string): void => {
    const socket = new Socket();
    const ticket = {
      sandboxId,
      holder: name,
      port: 5173,
      person: person.value,
    };
    const forwards = partial<ForwardSessionsPort>({
      renewEvery: () => 30_000,
      stream: async () => new PassThrough(),
      renew: async () => OPEN,
      reattach: async () => OPEN,
      release: async () => undefined,
    });
    const lease = new ForwardLease(
      ticket,
      forwards,
      doors.access(person.value, sandboxId),
      QUIET,
      () => undefined,
    );
    const stream = new ForwardStream(
      asWebSocket(socket),
      ticket,
      forwards,
      doors.session(requestOf(person), person.value),
      QUIET,
    );
    open.set(name, true);
    lease.add(stream);
    void stream.run().finally(() => {
      lease.remove(stream);
      open.set(name, false);
    });
    ends.push(() => socket.terminate());
  };
  const controller = new RunStreamController(
    new WatchRunStream(
      runs,
      partial<RunJournalEntryReaderPort>({ entriesSince: async () => [] }),
      new InMemoryRunStream(),
    ),
    sessions,
    rechecks,
  );
  const stream = async (
    name: string,
    person: UserId,
    runId: RunId,
  ): Promise<void> => {
    const events = await controller.watch(
      runId.value,
      { id: person.value, email: '', name: '' },
      { cookie: person.value },
    );
    open.set(name, true);
    const subscription = events.subscribe({
      complete: () => open.set(name, false),
    });
    ends.push(() => subscription.unsubscribe());
  };

  try {
    editor('editor of the task', BEA, 'sandbox_task');
    forward('forward of the task', BEA, 'sandbox_task');
    editor('editor of the chat', BEA, 'sandbox_chat');
    await stream('run of the task', BEA, TASK_RUN);
    await stream('run of the chat', BEA, CHAT_RUN);
    editor('editor of another', ADA, 'sandbox_task');
    forward('forward of another', ADA, 'sandbox_task');
    await stream('run of another', ADA, TASK_RUN);
    await vi.advanceTimersByTimeAsync(0);

    const after = {
      open: [] as (readonly string[])[],
      others: [] as boolean[],
    };

    for (const step of steps) {
      world.step(step);
      await vi.advanceTimersByTimeAsync(
        step === 'a minute passes'
          ? MINUTE
          : step === 'six minutes pass'
            ? 6 * MINUTE
            : 0,
      );
      after.open.push(THINGS.filter((each) => open.get(each) === true));
      after.others.push(
        ['editor of another', 'forward of another', 'run of another'].every(
          (each) => open.get(each) === true,
        ),
      );
    }

    observe('open', after.open);
    observe('others', after.others);

    const opens = await Promise.all(
      (
        [
          ['editor of the task', 'sandbox_task'],
          ['editor of the chat', 'sandbox_chat'],
        ] as const
      ).map(async ([name, sandboxId]) =>
        (await doors.opensTo(BEA.value, sandboxId).catch(() => false))
          ? [name]
          : [],
      ),
    );
    observe('opens', opens.flat());
  } finally {
    ends.forEach((end) => {
      end();
    });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  }
};

const historyOf = (...steps: readonly Step[]): { enumerated: number } => ({
  enumerated: HISTORIES.findIndex((each) => each.join() === steps.join()),
});

oracleProperty<readonly Step[], Expected>({
  id: 'open-connections',
  law: {
    statement:
      'What a person has open closes within a minute after they may not have it any more, and all else stays open: an editor or a forward in the sandbox of a task, an editor in their own chat, and the stream of a run. It does not matter whether they were suspended, are no longer in the team, have a lower role, or signed out. A change that is taken back before anybody asks closes nothing, and what has closed does not open again on its own. One no is enough, also when another question has no answer. When nobody says no and not every question has an answer, it stays, but it closes within six minutes. A socket that opens is judged by what is so at that moment, and without an answer it does not open. What other people have open in the same sandbox and on the same run stays.',
    authority:
      "open-connections.e2e-spec.ts: 'closes the editor and the forward of a person who %s, and nobody else’s', 'asks for the access of now when a socket opens, whenever its ticket was given', 'closes what was opened with a session that ended, and leaves the other sessions of the person', and 'ends the run stream of a person who may not watch the run any more, at the next keepalive'. Who may have what is in team-task-access.e2e-spec.ts, run-access.e2e-spec.ts and sandbox-editors.e2e-spec.ts. How long nobody may have to answer is in access-rechecks.spec.ts: 'keeps a connection for some minutes while the question %s, and then closes it'.",
    limits:
      'Up to four steps from a signed-in member of the team, on one server. What fails is the session, everything about the access, or both, and it fails at once: an answer that is slow or never comes is in access-rechecks.spec.ts. The queries behind the access are simple ones of the driver: the role of a member, the team a person can see, the owner of a chat, the requester of a run and the key of a sandbox. The session is one of the driver too, and that a check does not make it last longer is in better-auth.session-reader.spec.ts. The sandbox runs all the time, its lease can always be renewed, and somebody who closes a socket gets an answer at once: editor-session.spec.ts and forward-lease.spec.ts have the others, the words a person reads, the end of the lease, and the lease a forward takes anew after an outage. Several servers do not share their answers, and each asks for its own connections: this is not here. That the gateways ask at all when a socket opens is in open-connections.e2e-spec.ts. Left out: the live stream of changes, which asks in the same way (live.controller.spec.ts); the shared drafts of tasks, which ask on their own; a team or a workspace that is deleted; and what goes on without a connection, such as a run they started.',
  },
  owns: [
    'src/platform/access/access-rechecks.ts#AccessRechecks.whileOpen',
    'src/platform/access/access-rechecks.ts#AccessRechecks.first',
    'src/platform/http/person-of-request.ts#stillSignedIn',
    'src/contexts/runners/presentation/websocket/sandbox-doors.ts#SandboxDoors.opensTo',
    'src/contexts/runners/application/services/sandbox-visitors.service.ts#SandboxVisitors.mayOpen',
    'src/contexts/work/application/services/working-copy-targets.service.ts#WorkingCopyTargets.mayOpen',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join('; ') || 'nothing',
  model,
  driver: noting(driver),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'open',
      'open is what they may have',
      seen(observations, 'open'),
      expected.open,
    ) ??
    differs(
      'others',
      'the others stay',
      seen(observations, 'others'),
      expected.others,
    ) ??
    differs(
      'opens',
      'a new socket is judged now',
      seen(observations, 'opens'),
      expected.opens,
    ) ??
    pass,
  calibrations: [
    {
      name: 'the editor of the task stays after they left the team',
      law: 'open is what they may have',
      history: historyOf('they leave the team', 'a minute passes'),
      corrupt: saying('open', [THINGS, THINGS]),
    },
    {
      name: 'everything stays after their session ended',
      law: 'open is what they may have',
      history: historyOf('their session ends', 'a minute passes'),
      corrupt: saying('open', [THINGS, THINGS]),
    },
    {
      name: 'a no does not count while the access cannot be read',
      law: 'open is what they may have',
      history: historyOf(
        'their session ends',
        'only their session can be read',
        'a minute passes',
      ),
      corrupt: saying('open', [THINGS, THINGS, THINGS]),
    },
    {
      name: 'everything stays for the whole of a long outage',
      law: 'open is what they may have',
      history: historyOf('the database goes', 'six minutes pass'),
      corrupt: saying('open', [THINGS, THINGS]),
    },
    {
      name: 'an outage closes everything at once',
      law: 'open is what they may have',
      history: historyOf('the database goes', 'a minute passes'),
      corrupt: saying('open', [THINGS, []]),
    },
    {
      name: 'another person loses their editor too',
      law: 'the others stay',
      history: historyOf('they are suspended', 'a minute passes'),
      corrupt: saying('others', [true, false]),
    },
    {
      name: 'a suspended person opens the editor again',
      law: 'a new socket is judged now',
      history: historyOf('they are suspended'),
      corrupt: saying('opens', ['editor of the task']),
    },
  ],
});
