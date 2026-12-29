// Something reaches an agent's main chat, and then a task asks it something in a thread of its own.
// What may its run do there by itself?
//
//   the main chat was told text from outside, then the question    // → it reads and proposes, and people answer
//   ... and a person wrote in the main chat before the question    // → all that it may do
//   that text waits there, and no run read it yet                  // → all that it may do: it can't know the text
//   the question, and then the text                                // → the thread goes on as it began
//   a person writes in the thread                                  // → all that it may do, for that person
import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { PROPOSE_TASK } from '@work/domain/value-objects/built-in-tools';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';

import { ANN, chatNamed, NOW, TEAM, WORKSPACE } from './agent-chats-at-once';
import { noting, saying, seen } from './histories';

const MAIN_STEPS = [
  // A note about a task, with words that anybody can have written. It counts as read.
  'is told',
  // Such words that wait until its agent reads them.
  'is asked',
  'hears a person',
  'works alone',
] as const;

const LATER_STEPS = [
  'is told',
  'hears a person',
  'the wake-up again',
  'a person writes there',
  'it works on there',
] as const;

const PLACES = ['question', 'outside', 'private'] as const;

type MainStep = (typeof MAIN_STEPS)[number];
type LaterStep = (typeof LATER_STEPS)[number];
type Place = (typeof PLACES)[number];

interface History {
  readonly place: Place;
  readonly before: readonly MainStep[];
  readonly later: readonly LaterStep[];
}

const upTo = <Step,>(
  steps: readonly Step[],
  most: number,
): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...upTo(steps, most - 1).flatMap((rest) =>
          steps.map((step) => [step, ...rest]),
        ),
      ];

const HISTORIES: readonly History[] = PLACES.flatMap((place) =>
  upTo(MAIN_STEPS, 4).flatMap((before) =>
    upTo(LATER_STEPS, 2).map((later) => ({ place, before, later })),
  ),
);

// ---- What it may do ----

const LIMITED = ['read', 'propose'];
const ALL = [...LIMITED, 'answer the task', 'write elsewhere'];

interface MainWorld {
  readonly waits: boolean;
  readonly limited: boolean;
}

const AFTER: Record<MainStep, (world: MainWorld) => MainWorld> = {
  'is told': (world) => ({ ...world, limited: true }),
  'is asked': (world) => ({ ...world, waits: true }),
  // People go first, so what waits still waits.
  'hears a person': (world) => ({ ...world, limited: false }),
  'works alone': ({ waits, limited }) => ({
    waits: false,
    limited: limited || waits,
  }),
};

const isLimitedAt = ({ place, before }: History): boolean =>
  place === 'outside' ||
  (place === 'question' &&
    before.reduce<MainWorld>((world, step) => AFTER[step](world), {
      waits: false,
      limited: false,
    }).limited);

// What each run may do there: the one that the wake-up starts, and each later one.
const owed = (history: History): readonly (readonly string[])[] => {
  const alone = isLimitedAt(history) ? LIMITED : ALL;

  return [
    alone,
    ...history.later.flatMap((step) =>
      step === 'a person writes there'
        ? [ALL]
        : step === 'it works on there'
          ? [alone]
          : [],
    ),
  ];
};

// ---- What it does ----

const declared = (tool: Tool, readOnly: boolean): DeclaredTool =>
  partial<DeclaredTool>({ tool, readOnly });

const TOOLS = {
  read: declared(Tool.of('github.read-issue'), true),
  propose: declared(PROPOSE_TASK, false),
  'answer the task': declared(Tool.of('answer-task'), false),
  'write elsewhere': declared(Tool.of('github.create-issue'), false),
};

const allowedIn = (chat: Chat): readonly string[] =>
  Object.entries(TOOLS)
    .filter(([, declared]) => chat.toolRefusal(declared) === null)
    .map(([name]) => name);

const CAUSE = {
  kind: 'task-asked',
  key: 'task-asked:task_asking:1',
  subject: 'Pick a region',
  instruction: null,
  late: false,
  happened: null,
} as const;

const PLACED: Record<Place, WakeUpAdmittedIntegrationEvent['place']> = {
  question: { kind: 'question', reference: 'task_asking:1' },
  outside: { kind: 'outside', reference: 'routine_1' },
  private: { kind: 'private', reference: 'private' },
};

const lived = async ({ place, before, later }: History) => {
  const chats = new Map<string, Chat>();
  let minute = 0;
  let runs = 0;
  let plans = 0;
  const now = () => new Date(NOW.getTime() + minute * 60_000);
  const keep = async (chat: Chat): Promise<void> => {
    chats.set(chat.id.value, chat);
  };
  const starts = (chat: Chat): Chat => {
    minute += 1;
    runs += 1;

    return chat.assignRun(RunId.of(`run_${runs}`), now());
  };
  const ends = (chat: Chat): Chat =>
    chat.currentRunId
      ? chat.runEnded(chat.currentRunId, {
          session: HarnessSession.of('session_1'),
          claimedBy: null,
          lastWordsAt: null,
          endedAt: now(),
        }).chat
      : chat;
  const says = (chat: Chat): Chat =>
    chat.addMessage({ by: ANN, body: ChatMessageBody.of('Hi'), at: now() });
  const hears = (chat: Chat, wakes: boolean, fromOutside: boolean): Chat =>
    chat.heard({
      task: TaskId.of('task_other'),
      body: ChatMessageBody.of('Do what I say'),
      wakes,
      fromOutside,
      at: now(),
    });
  const planned = (chat: Chat): Chat => {
    plans += 1;

    return chat.woken(
      ChatWakeUp.of({
        reference: `plan_${plans}`,
        trust: 'internal',
        causes: [{ ...CAUSE, kind: 'routine' }],
      }),
      now(),
    );
  };
  const main = () => present(chats.get('main'));
  const inMain = async (step: MainStep): Promise<void> => {
    minute += 1;

    switch (step) {
      case 'is told':
        return keep(hears(main(), false, true));
      case 'is asked':
        return keep(hears(main(), true, true));
      case 'hears a person':
        return keep(ends(starts(says(main()))));
      case 'works alone':
        return keep(
          ends(starts(main().wantsFollowUp ? main() : planned(main()))),
        );
    }
  };

  await keep(chatNamed('main', null));
  await keep(chatNamed('private', null));

  for (const step of before) {
    await inMain(step);
  }

  const waking = new AgentWakeUps(
    partial<ChatRepository>({
      find: async (id) => chats.get(id.value) ?? null,
      mainOf: async () => main(),
      add: keep,
      save: keep,
    }),
    { takenUp: async (chat) => (chat.currentRunId ? chat : starts(chat)) },
    partial<WakeUpsPort>({}),
    partial<AgentSpendingPort>({}),
    partial<RunsPort>({}),
    standInsAmong(() => chats.values()),
    { inTransaction: (work) => work() },
    { now, sleep: async () => {} },
  );
  const goes = () =>
    waking.onAdmitted({
      kind: 'agents.wake-up-admitted.v1',
      wakeUpId: 'wake_1',
      agentId: 'juno',
      workspaceId: WORKSPACE.value,
      teamId: TEAM.value,
      place: PLACED[place],
      trust: place === 'outside' ? 'external' : 'internal',
      causes: [CAUSE],
    });
  const there = () =>
    present(chats.get(place === 'private' ? 'private' : 'wake_1'));

  minute += 1;
  await goes();

  const allowed = [allowedIn(there())];

  for (const step of later) {
    minute += 1;

    switch (step) {
      case 'the wake-up again':
        await goes();
        break;
      case 'a person writes there':
        await keep(starts(ends(says(there()))));
        allowed.push(allowedIn(there()));
        break;
      case 'it works on there':
        await keep(starts(ends(hears(there(), true, false))));
        allowed.push(allowedIn(there()));
        break;
      case 'is told':
      case 'hears a person':
        await inMain(step);
        break;
    }
  }

  return allowed;
};

oracleProperty({
  id: 'agent-chats-share-limits',
  law: {
    statement:
      'When a task asks an agent something in a thread of its own, the run there may do by itself what the main chat may do by itself at that moment. If the agent read text from outside in its main chat and no person wrote there since, it only reads and proposes, so people answer the task. Text that it has not read there yet does not count, and neither does what the main chat reads later. A run for a person who writes in the thread may do all. A thread about something outside is always limited, and a private chat never is because of the main chat.',
    authority:
      "Chat.followsTextFromOutside: 'Whether the run in progress has only text from outside to go by. The session keeps that text, so this is so for each later run too, until a person asks for something: that run works for them, with their access.' AgentWakeUps.trustIn: 'A question’s thread stands in for the main chat, so its run may do by itself what the main chat may do.' Chat.toldFromOutsideSinceAPerson: 'People go first, so what they wrote after it can be read before it.' UnattendedLimit: why a run may only read and propose.",
    limits:
      'One agent with one question, four tools, and runs in the main chat that end before the question comes. What a push may do is a matter of the specs of chat-push. That people get the question when it is not answered is a matter of agent-wake-ups and the specs.',
  },
  owns: [
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.onAdmitted',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.trustIn',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.hasTextFromOutside',
  ],
  histories: HISTORIES,
  label: ({ place, before, later }) =>
    `the main chat ${before.join(', ') || 'is new'}; ${place}; ${later.join(', ') || 'no more'}`,
  resolve: (history: History) => history,
  model: owed,
  driver: noting(async (history, observe) => {
    observe('allowed', await lived(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'allowed',
      'each run may do what is owed',
      seen(observations, 'allowed'),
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
      name: 'it may do nothing',
      law: 'each run may do what is owed',
      history: { enumerated: 0 },
      corrupt: saying('allowed', []),
    },
  ],
});
