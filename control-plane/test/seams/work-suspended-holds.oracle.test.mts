// Which tasks go back to the line when the person who holds them is suspended.
//
//   ada is suspended; the fact arrives                      // → her task from a chat goes on, the one she holds herself stays
//   ada is suspended; the check runs                        // → the same, also when no fact ever arrives
//   ada is suspended; she is taken back; the fact arrives   // → nothing: she can let go herself again
//   ada is suspended; the fact arrives; she is taken back   // → the hold does not come back
//   ada is suspended; the fact of bob arrives               // → nothing
import type { MemberOfWorkspace } from '@identity/application/ports/suspended-members.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { OpenChatHold } from '@work/application/ports/chat-holds.port';
import { LineResuming } from '@work/application/services/line-resuming.service';
import { ReleaseSuspendedHolds } from '@work/application/services/release-suspended-holds.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen, upToFourSteps } from './histories';

const NOW = new Date('2026-12-29T09:00:00.000Z');
const LATER = new Date('2026-12-29T10:00:00.000Z');
const PEOPLE = {
  ada: UserId.of('user_ada'),
  bob: UserId.of('user_bob'),
} as const;

type Person = keyof typeof PEOPLE;

const HERE = 'ws_here';
const ELSEWHERE = 'ws_elsewhere';

// Who holds each task, from where, and in which workspace.
const TASKS = {
  'ada from a chat': { by: 'ada', chat: true, workspace: HERE },
  'ada herself': { by: 'ada', chat: false, workspace: HERE },
  'ada from a chat elsewhere': { by: 'ada', chat: true, workspace: ELSEWHERE },
  'bob from a chat': { by: 'bob', chat: true, workspace: HERE },
  'ada from a chat, later': { by: 'ada', chat: true, workspace: HERE },
} as const;

type Name = keyof typeof TASKS;

const LATE: Name = 'ada from a chat, later';
const NAMES: readonly Name[] = [
  'ada from a chat',
  'ada herself',
  'ada from a chat elsewhere',
  'bob from a chat',
  LATE,
];

const STEPS = [
  'ada is suspended',
  'ada is taken back',
  'bob is suspended',
  'the fact of ada arrives',
  'the fact of bob arrives',
  'the check runs',
  'a chat of ada holds one more',
] as const;

type Step = (typeof STEPS)[number];

interface State {
  readonly suspended: readonly Person[];
  readonly held: readonly Name[];
  readonly released: readonly Name[];
}

const BEGUN: State = {
  suspended: [],
  held: NAMES.filter((each) => each !== LATE),
  released: [],
};

const letGo = (state: State, people: readonly Person[]): State => {
  const gone = state.held.filter((name) => {
    const { by, chat, workspace } = TASKS[name];

    return (
      chat &&
      workspace === HERE &&
      people.includes(by) &&
      state.suspended.includes(by)
    );
  });

  return {
    ...state,
    held: state.held.filter((each) => !gone.includes(each)),
    released: [...state.released, ...gone],
  };
};

// What the rule says of one step.
const after = (state: State, step: Step): State => {
  switch (step) {
    case 'ada is suspended':
      return {
        ...state,
        suspended: [...new Set<Person>([...state.suspended, 'ada'])].sort(),
      };
    case 'bob is suspended':
      return {
        ...state,
        suspended: [...new Set<Person>([...state.suspended, 'bob'])].sort(),
      };
    case 'ada is taken back':
      return {
        ...state,
        suspended: state.suspended.filter((each) => each !== 'ada'),
      };
    case 'the fact of ada arrives':
      return letGo(state, ['ada']);
    case 'the fact of bob arrives':
      return letGo(state, ['bob']);
    case 'the check runs':
      return letGo(state, ['ada', 'bob']);
    case 'a chat of ada holds one more':
      return state.held.includes(LATE) || state.released.includes(LATE)
        ? state
        : { ...state, held: [...state.held, LATE] };
  }
};

const lineIn = (workspace: string): LineMap => {
  let next = 0;

  return deliveryLineOf({
    workspaceId: WorkspaceId.of(workspace),
    teamId: TeamId.of(`team_${workspace}`),
    harness: HarnessId.of('dev'),
    newId: () => `${workspace}_${next++}`,
  });
};

const LINES: readonly LineMap[] = [lineIn(HERE), lineIn(ELSEWHERE)];

const heldTask = (name: Name): Task => {
  const { by, chat, workspace } = TASKS[name];
  const line = LINES.find((each) => each.workspaceId.value === workspace);
  const station = line?.stationKeyed(StationKey.of('implementation'));

  if (!line || !station) {
    throw new Error(`no line in ${workspace}`);
  }

  const person = PEOPLE[by];
  const firstRun = RunId.of(`first run of ${name}`);
  const hold = HoldId.of(`hold of ${name}`);

  if (chat) {
    return Task.openedInChat({
      ledFromOutside: false,
      line,
      at: station.id,
      title: TaskTitle.of(name),
      description: null,
      branch: Branch.of('fix/uploads'),
      defaultBranch: Branch.of('main'),
      rank: TaskRank.of('i'),
      by: person,
      members: TeamMembers.of(Object.values(PEOPLE)),
      chat: ChatId.of(`chat of ${name}`),
      hold,
      now: NOW,
      newId: () => name,
    });
  }

  const task = Task.add({
    line,
    at: station.id,
    title: TaskTitle.of(name),
    rank: TaskRank.of('i'),
    now: NOW,
    newId: () => name,
  });

  return task.assignRun(firstRun, line).heldOnMessage(
    firstRun,
    {
      id: hold,
      members: TeamMembers.of(Object.values(PEOPLE)),
      line,
      currentRunStarted: true,
      at: NOW,
    },
    {
      line,
      body: TaskNoteBody.of('Let me look.'),
      at: NOW,
      voice: Voice.person(person),
    },
    station.id,
    {
      person,
      team: TeamStanding.of({
        seesTeam: true,
        actsOnTeam: true,
        memberOfTeam: true,
      }),
      actors: everybodyActs,
    },
  );
};

const copyOf = (task: Task): Task => Task.rehydrate({ ...task });

const world = () => {
  const tasks = new Map<string, Task>();
  const suspended = new Set<string>();
  const add = (name: Name) => tasks.set(name, heldTask(name));

  for (const name of BEGUN.held) {
    add(name);
  }

  const repository: Pick<TaskRepository, 'find' | 'save'> = {
    find: async (id) => {
      const found = tasks.get(id.value);

      return found ? copyOf(found) : null;
    },
    save: async (task) => {
      tasks.set(task.id.value, copyOf(task));
    },
  };
  let run = 0;
  const releasing = new ReleaseSuspendedHolds(
    {
      open: async (of) =>
        [...tasks.values()].flatMap((task): OpenChatHold[] => {
          const hold = task.openHold;

          return hold?.chat &&
            (!of ||
              (of.workspaceId.equals(task.workspaceId) &&
                of.userId.equals(hold.by)))
            ? [
                {
                  workspaceId: task.workspaceId,
                  taskId: task.id,
                  userId: hold.by,
                },
              ]
            : [];
        }),
    },
    {
      suspendedAmong: async (members: readonly MemberOfWorkspace[]) =>
        members.filter(
          (each) =>
            each.workspaceId.value === HERE && suspended.has(each.userId.value),
        ),
    },
    repository,
    {
      findByStation: async (id: StationId) =>
        LINES.find((each) => each.stationAt(id)) ?? null,
    },
    new LineResuming(
      { placementsAt: async () => [] },
      partial<ConstructorParameters<typeof LineResuming>[1]>({}),
      { runIdFor: async () => RunId.of(`run_${++run}`) },
      partial<ClockPort>({ now: () => LATER }),
    ),
    { inTransaction: (work) => work() },
  );
  const told = (person: Person) =>
    releasing.of({
      workspaceId: WorkspaceId.of(HERE),
      userId: PEOPLE[person],
    });

  const take: Record<Step, () => unknown> = {
    'ada is suspended': () => suspended.add(PEOPLE.ada.value),
    'ada is taken back': () => suspended.delete(PEOPLE.ada.value),
    'bob is suspended': () => suspended.add(PEOPLE.bob.value),
    'the fact of ada arrives': () => told('ada'),
    'the fact of bob arrives': () => told('bob'),
    'the check runs': () => releasing.everywhere(),
    'a chat of ada holds one more': () => (tasks.has(LATE) ? null : add(LATE)),
  };

  return {
    take: async (step: Step) => {
      await take[step]();
    },
    held: () => NAMES.filter((name) => tasks.get(name)?.onHold ?? false),
    ended: async () => {
      const all = await Promise.all(
        NAMES.map((name) => repository.find(TaskId.of(name))),
      );

      return all.flatMap((task) => {
        const ends =
          task?.notes.filter((each) => each.form === 'resumed') ?? [];

        return task && ends.length > 0
          ? [
              {
                task: task.id.value,
                told: ends.map((each) => [
                  each.voice.kind,
                  each.voice.author?.value ?? null,
                  each.body.value.startsWith('The hold ended. '),
                  /chat|suspend|ada/i.test(each.body.value),
                ]),
                runs: task.running,
              },
            ]
          : [];
      });
    },
  };
};

const LAWS = {
  held: 'a suspended person’s holds from a chat end, and no other hold does',
  ended:
    'the task goes on where it is, and its trail says once that the hold ended',
} as const;

const endedAs = (names: readonly Name[]) =>
  NAMES.filter((each) => names.includes(each)).map((task) => ({
    task,
    told: [['world', null, true, false]],
    runs: true,
  }));

oracleProperty({
  id: 'work-suspended-holds',
  law: {
    statement:
      'Once Spotlight hears that the access of a person ended, or looks by itself, it ends each hold for an agent chat of a person who is suspended in that workspace at that moment. A hold at the task itself stays, as others can end it. So do the holds of other people, and those of the person in other workspaces. The task then runs again at its station. Its trail says once that the hold ended, in nobody’s name, and names neither the chat nor the suspension. A person who is taken back does not get the hold back, and to hear the fact late, twice or never changes nothing of this.',
    authority:
      'Owner, 2026-12-29: when a member is suspended, Spotlight releases the tasks that they hold from a private chat by itself, and nobody learns anything of the chat; task.chat-hold.spec.ts.',
    limits:
      'One station and no move that waited; those are laws of the task. Which holds the database lists, and who it says is suspended, is tested against Postgres.',
  },
  owns: [
    'src/contexts/work/application/services/release-suspended-holds.service.ts#ReleaseSuspendedHolds',
    'src/contexts/work/application/services/line-resuming.service.ts#LineResuming.released',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.releasedAsSuspended',
  ],
  histories: upToFourSteps(STEPS, BEGUN, after),
  label: (steps) => steps.join('; ') || 'nothing happens',
  model: (steps) => {
    const states = steps.reduce<readonly State[]>(
      (all, step) => [...all, after(all[all.length - 1] ?? BEGUN, step)],
      [BEGUN],
    );
    const last = states[states.length - 1] ?? BEGUN;

    return {
      held: states.map((each) =>
        NAMES.filter((name) => each.held.includes(name)),
      ),
      ended: endedAs(last.released),
    };
  },
  driver: noting<readonly Step[]>(async (steps, observe) => {
    const { take, held, ended } = world();
    const all = [held()];

    for (const step of steps) {
      await take(step);
      all.push(held());
    }

    observe('held', all);
    observe('ended', await ended());
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('held', LAWS.held, seen(observations, 'held'), expected.held) ??
    differs('ended', LAWS.ended, seen(observations, 'ended'), expected.ended) ??
    pass,
  calibrations: [
    {
      name: 'a hold ends though nobody is suspended',
      law: LAWS.held,
      history: { enumerated: 0 },
      corrupt: saying('held', [[]]),
    },
    {
      name: 'the trail says that a hold ended that did not',
      law: LAWS.ended,
      history: { enumerated: 0 },
      corrupt: saying('ended', endedAs(['ada herself'])),
    },
  ],
});
