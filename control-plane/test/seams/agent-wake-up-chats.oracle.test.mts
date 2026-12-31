// An agent wakes up. Which of its chats does it work in?
//
//   the main chat's wake-up goes    // → the main chat
//   that of a routine for something outside goes    // → a new thread
//   that of a question goes, and is heard of again    // → one new thread, which is for that question
//   that of another question goes    // → a thread of its own
//   that of a thread that a person started goes    // → that thread
//   that of a chat that is gone goes    // → nowhere, so it is cancelled
//   that of a question goes, and lapses before it has a run    // → its thread stays, and nothing waits in it
import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import { AGENTS_EVENT_MAPPERS } from '@agents/application/integration-events/agents.event-mappers';
import { WakeUpPlaceMapper } from '@agents/application/mappers/wake-up-place.mapper';
import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { tasksFollowedBy } from '@work/application/services/followed-tasks.fake-spec';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';

import { noting, saying, seen, sequences } from './histories';

const WAKINGS = {
  'for the main chat': { kind: 'main' },
  'for a thread that a person started': { kind: 'thread', chatId: 'talk' },
  'for a thread that is gone': { kind: 'thread', chatId: 'gone' },
  'for a private chat': {
    kind: 'private',
    chatId: 'private',
    personId: 'ann',
  },
  'for a private chat that is gone': {
    kind: 'private',
    chatId: 'gone',
    personId: 'ann',
  },
  'for something outside': { kind: 'outside', routineId: 'routine_1' },
  'for something else outside': { kind: 'outside', routineId: 'routine_1' },
  'for a question': { kind: 'question', question: 'task_1:3' },
  'for the next question of the task': {
    kind: 'question',
    question: 'task_1:7',
  },
  'for what is no question': { kind: 'question', question: 'task_1' },
} as const satisfies Record<string, WakeUpPlaceView>;

type Waking = keyof typeof WAKINGS;

const NAMES = Object.keys(WAKINGS).filter(
  (each): each is Waking => each in WAKINGS,
);

interface Step {
  readonly waking: Waking;
  readonly how: 'goes' | 'lapses';
}

const STEPS: readonly Step[] = NAMES.flatMap((waking) =>
  (['goes', 'lapses'] as const).map((how) => ({ waking, how })),
);

const HISTORIES = sequences(STEPS, 3);

// ---- What must become of it ----

interface Place {
  readonly about: string;
  /** Each wake-up that came to the chat, and whether it still waits for a run. */
  readonly wakings: readonly (readonly [Waking, boolean])[];
}

interface World {
  readonly chats: Readonly<Record<string, Place>>;
  readonly cancelled: readonly Waking[];
}

const BEFORE: World = {
  chats: {
    main: { about: 'the team', wakings: [] },
    talk: { about: 'a message', wakings: [] },
    private: { about: 'a person', wakings: [] },
  },
  cancelled: [],
};

/** The chat of each, and what the chat is about if it opens one. Null: it has none. */
const CHATS: Record<
  Waking,
  { readonly id: string; readonly opens: string | null } | null
> = {
  'for the main chat': { id: 'main', opens: null },
  'for a thread that a person started': { id: 'talk', opens: null },
  'for a thread that is gone': null,
  'for a private chat': { id: 'private', opens: null },
  'for a private chat that is gone': null,
  'for something outside': {
    id: 'for something outside',
    opens: 'something outside',
  },
  'for something else outside': {
    id: 'for something else outside',
    opens: 'something outside',
  },
  'for a question': {
    id: 'for a question',
    opens: 'question 3 of task_1',
  },
  'for the next question of the task': {
    id: 'for the next question of the task',
    opens: 'question 7 of task_1',
  },
  'for what is no question': null,
};

const after = (world: World, { waking, how }: Step): World => {
  const home = CHATS[waking];
  const chat = home && world.chats[home.id];
  const put = (id: string, place: Place): World => ({
    ...world,
    chats: { ...world.chats, [id]: place },
  });

  if (how === 'lapses') {
    return home && chat
      ? put(home.id, {
          ...chat,
          wakings: chat.wakings.map(([each, waits]) => [
            each,
            waits && each !== waking,
          ]),
        })
      : world;
  }

  if (!home) {
    return { ...world, cancelled: [...world.cancelled, waking] };
  }

  const place = chat ?? { about: home.opens ?? 'nothing', wakings: [] };

  return place.wakings.some(([each]) => each === waking)
    ? world
    : put(home.id, { ...place, wakings: [...place.wakings, [waking, true]] });
};

// ---- What becomes of it ----

const NOW = new Date('2027-01-04T12:00:00.000Z');

const JUNO = {
  id: AgentId.of('juno'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
};

const PLACE = { workspaceId: JUNO.workspaceId, teamId: JUNO.teamId, now: NOW };

const admitted = (waking: Waking): WakeUpAdmittedIntegrationEvent => {
  const events = WakeUp.request({
    id: WakeUpId.of(waking),
    agent: JUNO,
    place: WakeUpPlaceMapper.toPlace(WAKINGS[waking]),
    cause: WakeUpCause.of({
      kind: 'task-asked',
      key: waking,
      subject: waking,
      instruction: null,
    }),
    at: NOW,
  })
    .admit(0, NOW)
    .pullEvents();

  for (const event of events) {
    for (const mapper of AGENTS_EVENT_MAPPERS) {
      const published =
        mapper.from === event.kind ? mapper.map(event, NOW) : null;

      if (published?.kind === 'agents.wake-up-admitted.v1') {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        return published as WakeUpAdmittedIntegrationEvent;
      }
    }
  }

  throw new Error('Nobody hears of it');
};

const aboutOf = ({ scope }: Chat): string => {
  if (scope.kind !== 'thread') {
    return scope.kind === 'main' ? 'the team' : 'a person';
  }

  if (scope.question) {
    return `question ${scope.question.ask.value} of ${scope.question.task.value}`;
  }

  return scope.startedFrom ? 'a message' : 'something outside';
};

const isWaking = (value: string | undefined): value is Waking =>
  value !== undefined && value in WAKINGS;

const lived = async (steps: readonly Step[]): Promise<World> => {
  const chats = new Map<string, Chat>();
  const cancelled: Waking[] = [];
  const keep = async (chat: Chat): Promise<void> => {
    chats.set(chat.id.value, chat);
  };

  await keep(
    Chat.openMain({
      ...PLACE,
      agent: JUNO.id,
      title: ChatTitle.of('Juno'),
      newId: () => 'main',
    }),
  );

  const said = {
    ...PLACE,
    agent: JUNO.id,
    startedBy: UserId.of('ann'),
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Hi'),
    lines: [],
  };

  await keep(Chat.start({ ...said, newId: () => 'private' }));
  await keep(
    Chat.startThread({
      ...said,
      startedFrom: MessagePosition.of(0),
      newId: () => 'talk',
    }),
  );

  const waking = new AgentWakeUps(
    partial<ChatRepository>({
      find: async (id) => chats.get(id.value) ?? null,
      mainOf: async () => chats.get('main') ?? null,
      add: async (chat) => {
        if (chats.has(chat.id.value)) {
          throw new Error('It has this chat already');
        }

        await keep(chat);
      },
      save: async (chat) => {
        if (!chats.has(chat.id.value)) {
          throw new Error('It has no such chat');
        }

        await keep(chat);
      },
    }),
    // No host is there yet, so nothing gets a run.
    { takenUp: async (chat) => chat },
    partial<WakeUpsPort>({
      cancel: async (id) => {
        if (isWaking(id)) {
          cancelled.push(id);
        }
      },
    }),
    partial<AgentSpendingPort>({}),
    partial<RunsPort>({}),
    standInsAmong(() => chats.values()),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
    { hasMain: async () => true },
    tasksFollowedBy(JUNO.id),
  );

  for (const step of steps) {
    const event = admitted(step.waking);

    await (step.how === 'goes'
      ? waking.onAdmitted(event)
      : waking.over({ ...event, kind: 'agents.wake-up-lapsed.v1' }));
  }

  return {
    chats: Object.fromEntries(
      [...chats].map(([id, chat]) => [
        id,
        {
          about: aboutOf(chat),
          wakings: chat.messages.flatMap(({ wakeUp, waitsForRun }) =>
            isWaking(wakeUp?.reference)
              ? [[wakeUp.reference, waitsForRun] as const]
              : [],
          ),
        },
      ]),
    ),
    cancelled,
  };
};

oracleProperty({
  id: 'agent-wake-up-chats',
  law: {
    statement:
      'A wake-up reaches people in its place, once, however often somebody says that it goes. The main chat, a private chat and a thread that a person started are there already. For something outside, and for a question of a task, it opens a thread of its own, which knows the question that it is for. A wake-up without a place is cancelled. One that is over waits in no chat for a run, and its thread stays.',
    authority:
      "The glossary of CONTRIBUTING.md on wake-up place ('Where a wake-up reaches people'). WakeUpPlace.question: 'Each question of a task has a place of its own'. AgentWakeUps: 'A thread for something outside or for a question is named by its wake-up, so that hearing of it again finds the same one.' and 'It waited too long, or its place is gone. Without this it would wait in the chat for a run that never starts.'",
    limits:
      'Ten wake-ups, a server that hears of one thing at a time, and an agent that no host runs yet, so that every wake-up still waits when it is over. That the text of a question is trusted as the task is, is a matter of the specs.',
  },
  owns: [
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.onAdmitted',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.over',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.placeOf',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.threadFor',
    'src/contexts/work/domain/value-objects/task-question.vo.ts#TaskQuestion.parsed',
  ],
  histories: HISTORIES,
  label: (steps) =>
    steps.map(({ waking, how }) => `one ${waking} ${how}`).join(', ') ||
    'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => steps.reduce(after, BEFORE),
  driver: noting(async (steps, observe) => {
    observe('chats', await lived(steps));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'chats',
      'each wake-up waits in its place',
      seen(observations, 'chats'),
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
      name: 'the main chat is gone',
      law: 'each wake-up waits in its place',
      history: { enumerated: 0 },
      corrupt: saying('chats', { ...BEFORE, chats: {} }),
    },
  ],
});
