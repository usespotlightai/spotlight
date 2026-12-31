// Something reaches an agent's main chat, and then a task asks it something in a thread of its own.
// What may its run do there by itself?
//
//   the main chat was told text from outside, then the question    // → it reads and proposes, and people answer
//   ... and a person wrote in the main chat before the question    // → all that it may do
//   that text waits there, and no run read it yet                  // → all that it may do: it can't know the text
//   the question, and then the text                                // → the thread goes on as it began
//   the main chat reads such text later and speaks of it           // → a run of the thread doesn't find that
//   text from outside led to the task, and the thread says something // → a run of the main chat doesn't find that
//   a person writes in the thread                                  // → all that it may do, for that person
import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { ChatRepliesPort } from '@work/application/ports/chat-replies.port';
import type { AgentToolContext } from '@work/application/services/agent-tools/agent-tool';
import { DismissedProposalsTool } from '@work/application/services/agent-tools/dismissed-proposals.tool';
import { SearchConversationTool } from '@work/application/services/agent-tools/search-conversation.tool';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { tasksFollowedBy } from '@work/application/services/followed-tasks.fake-spec';
import {
  mainsAmong,
  standInsAmong,
} from '@work/application/services/main-chat-stand-ins.fake-spec';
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
  // The main chat is told text from outside. Its agent speaks of it and proposes a task because of it, and a person
  // dismisses that.
  'reads, speaks and proposes in vain',
  // So does the agent in the thread of another question.
  'another question’s thread speaks',
  'the wake-up again',
  'a person writes there',
  // The run goes on, and works for them from then on. A limited one takes nobody in.
  'a person joins the run there',
  'it works on there',
] as const;

const WORDS = [
  'here',
  'main, before',
  'main, later',
  'other question, later',
] as const;

const PROPOSALS = ['proposed before', 'proposed later'] as const;

const PLACES = [
  'question',
  // Its agent proposed the task because of text from outside.
  'question of a task from outside',
  'outside',
  'private',
] as const;

type MainStep = (typeof MAIN_STEPS)[number];
type LaterStep = (typeof LATER_STEPS)[number];
type Words = (typeof WORDS)[number];
type Proposal = (typeof PROPOSALS)[number];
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
    upTo(LATER_STEPS, before.length > 1 ? 2 : 3).map((later) => ({
      place,
      before,
      later,
    })),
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

const isForQuestion = (place: Place): boolean =>
  place === 'question' || place === 'question of a task from outside';

const mainWasLimited = ({ before }: History): boolean =>
  before.reduce<MainWorld>((world, step) => AFTER[step](world), {
    waits: false,
    limited: false,
  }).limited;

const isLimitedAt = (history: History): boolean =>
  history.place === 'outside' ||
  history.place === 'question of a task from outside' ||
  (history.place === 'question' && mainWasLimited(history));

// The stricter limit of the two holds.
const aloneIn = (history: History): readonly string[] =>
  !isLimitedAt(history)
    ? ALL
    : history.place === 'question of a task from outside' &&
        !mainWasLimited(history)
      ? [...LIMITED, 'answer the task']
      : LIMITED;

interface Now {
  readonly may: readonly string[];
  readonly finds: readonly string[];
  // What the team turned down.
  readonly learns: readonly string[];
  // Whose words a run finds that the main chat starts by itself.
  readonly mainFinds: readonly string[];
}

// What the run there may do, and whose words it finds, once the wake-up started it and after each later step.
const owed = (history: History): readonly Now[] => {
  const { place, before, later } = history;
  const alone = aloneIn(history);
  let forAPerson = false;
  // A person wrote to a limited run, which takes nobody in. The next run works for them.
  let personWaits = false;
  const said = new Set<Words>(
    before.some((step) => step === 'hears a person' || step === 'works alone')
      ? ['main, before']
      : [],
  );
  // Each time its agent works alone in the main chat, it also proposes a task there, and a person dismisses it.
  const proposed = new Set<Proposal>(
    before.includes('works alone') ? ['proposed before'] : [],
  );
  const now = (): Now => ({
    learns: PROPOSALS.filter(
      (each) =>
        proposed.has(each) &&
        (each === 'proposed before' || !isForQuestion(place) || forAPerson),
    ),
    may: forAPerson ? ALL : alone,
    mainFinds: WORDS.filter(
      (each) => said.has(each) && (each !== 'here' || place === 'question'),
    ),
    finds: WORDS.filter(
      (each) =>
        said.has(each) &&
        (each === 'here' ||
          (isForQuestion(place) && (each === 'main, before' || forAPerson))),
    ),
  });

  return [
    now(),
    ...later.map((step) => {
      switch (step) {
        case 'a person writes there':
        case 'it works on there':
          // The run before it is over, and said something.
          forAPerson = step === 'a person writes there' || personWaits;
          personWaits = false;
          said.add('here');
          break;
        case 'a person joins the run there':
          personWaits = !forAPerson && isLimitedAt(history);
          forAPerson = !personWaits;
          break;
        case 'hears a person':
          said.add('main, later');
          break;
        case 'reads, speaks and proposes in vain':
          said.add('main, later');
          proposed.add('proposed later');
          break;
        case 'another question’s thread speaks':
          said.add('other question, later');
          break;
        case 'is told':
        case 'the wake-up again':
          break;
      }

      return now();
    }),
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
  'question of a task from outside': {
    kind: 'question',
    reference: 'task_asking:1',
  },
  outside: { kind: 'outside', reference: 'routine_1' },
  private: { kind: 'private', reference: 'private' },
};

const lived = async ({ place, before, later }: History) => {
  const chats = new Map<string, Chat>();
  const said: { chat: string; at: Date; words: Words }[] = [];
  const proposals: { at: Date; title: Proposal }[] = [];
  let opened = false;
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
  const speaks = (chat: string, words: Words): void => {
    said.push({ chat, at: now(), words });
  };
  const inMain = async (step: MainStep): Promise<void> => {
    minute += 1;

    if (step === 'hears a person' || step === 'works alone') {
      speaks('main', opened ? 'main, later' : 'main, before');
    }

    if (step === 'works alone') {
      proposals.push({
        at: now(),
        title: opened ? 'proposed later' : 'proposed before',
      });
    }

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
    { hasMain: async () => true },
    tasksFollowedBy(AgentId.of('juno'), {
      onlyAnswers: place === 'question of a task from outside',
    }),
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

  const searching = new SearchConversationTool(
    { find: async (id) => chats.get(id.value) ?? null },
    mainsAmong(() => chats.values()),
    partial<ChatRepliesPort>({
      search: async (places) =>
        said
          .filter(({ chat, at }) =>
            places.some(
              ({ id, until }) => id.value === chat && (!until || at < until),
            ),
          )
          .map(({ at, words }) => ({ at, authorId: null, body: words })),
    }),
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
  );
  const asking = (chat = there()): AgentToolContext =>
    partial<AgentToolContext>({
      runId: present(chat.currentRunId).value,
      agentId: 'juno',
      workspaceId: WORKSPACE.value,
      chatId: chat.id.value,
      teamId: TEAM.value,
      requester: null,
    });
  const found = async (chat = there()): Promise<readonly string[]> => {
    const answer = JSON.stringify(
      await searching.call(asking(chat), { words: 'friday' }),
    );

    return WORDS.filter((each) => answer.includes(JSON.stringify(each)));
  };
  const dismissed = new DismissedProposalsTool(
    { find: async (id) => chats.get(id.value) ?? null },
    {
      ofTeam: async (_team, before) =>
        proposals
          .filter(({ at }) => !before || at < before)
          .map(({ at, title }) => ({
            title,
            description: null,
            dismissedAt: at,
            because: null,
          })),
    },
  );
  const learned = async (): Promise<readonly string[]> => {
    const answer = JSON.stringify(await dismissed.call(asking(), {}));

    return PROPOSALS.filter((each) => answer.includes(JSON.stringify(each)));
  };
  const foundInMain = async (): Promise<readonly string[]> => {
    const idle = main();

    await keep(planned(idle).assignRun(RunId.of('run_main'), now()));

    const finds = await found(main());

    await keep(idle);

    return finds;
  };
  const seenNow = async (): Promise<Now> => ({
    mainFinds: await foundInMain(),
    learns: await learned(),
    may: allowedIn(there()),
    finds: await found(),
  });

  minute += 1;
  opened = true;
  await goes();

  const went = [await seenNow()];

  for (const step of later) {
    minute += 1;

    switch (step) {
      case 'the wake-up again':
        await goes();
        break;
      case 'a person writes there':
        speaks(there().id.value, 'here');
        await keep(starts(ends(says(there()))));
        break;
      case 'it works on there':
        speaks(there().id.value, 'here');
        await keep(starts(ends(hears(there(), true, false))));
        break;
      case 'a person joins the run there': {
        const joined = says(there());

        await keep(
          joined.acknowledgeUpTo(
            present(joined.currentRunId),
            present(joined.messages[joined.messages.length - 1]).position,
            now(),
          ),
        );
        break;
      }
      case 'is told':
      case 'hears a person':
        await inMain(step);
        break;
      case 'reads, speaks and proposes in vain':
        await inMain('is told');
        await inMain('works alone');
        break;
      case 'another question’s thread speaks':
        await keep(chatNamed('other question', null));
        speaks('other question', 'other question, later');
        break;
    }

    went.push(await seenNow());
  }

  return went;
};

oracleProperty({
  id: 'agent-chats-share-limits',
  law: {
    statement:
      'When a task asks an agent something in a thread of its own, the run there may do by itself what the main chat may do by itself at that moment. If the agent read text from outside in its main chat and no person wrote there since, it only reads and proposes, so people answer the task. Text that it has not read there yet does not count, and neither does what the main chat reads later. A run for a person who writes in the thread may do all. A run there that nobody asked for finds what was said in the main chat and in the threads of other questions only from before the thread opened, as they can speak of text from outside later. The same goes for the proposals that the team turned down, wherever they were made. A run for a person finds all of it, also once the person joins a run that woke by itself. A limited run takes nobody in, and the next one works for them. Where text from outside led to the task that asks, the run may at most read, propose and answer, and people answer where the main chat is limited too. A run of the main chat finds all that was said in the threads of questions, but never what was said in the thread of such a task. A thread about something outside is always limited, and a private chat never is because of the main chat.',
    authority:
      "Chat.followsTextFromOutside: 'Whether the run in progress has only text from outside to go by. The session keeps that text, so this is so for each later run too, until a person asks for something: that run works for them, with their access.' Chat.joiningRun: 'One that reads text from outside stays closed to people.' QuestionThreads.limitsFor: 'A question’s thread stands in for the main chat, so its run may do by itself what the main chat may do.' Chat.toldFromOutsideSinceAPerson: 'People go first, so what they wrote after it can be read before it.' Chat.findsFromElsewhereUntil: 'A run here that nobody asked for would find that without a limit.' UnattendedLimit: why a run may only read and propose.",
    limits:
      'One agent with one question, four tools, and runs in the main chat that end before the question comes. Of the other ways to read what a chat left behind, as artifacts, open tasks and the notebook, nothing is said here. What a push may do is a matter of the specs of chat-push. That people get the question when it is not answered is a matter of agent-wake-ups and the specs.',
  },
  owns: [
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.onAdmitted',
    'src/contexts/work/domain/services/question-threads.ts#QuestionThreads.limitsFor',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.hasReadTextFromOutside',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.findsFromElsewhereUntil',
  ],
  histories: HISTORIES,
  label: ({ place, before, later }) =>
    `the main chat ${before.join(', ') || 'is new'}; ${place}; ${later.join(', ') || 'no more'}`,
  resolve: (history: History) => history,
  model: owed,
  driver: noting(async (history, observe) => {
    observe('went', await lived(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'went',
      'each run may do and finds what is owed',
      seen(observations, 'went'),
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
      law: 'each run may do and finds what is owed',
      history: { enumerated: 0 },
      corrupt: saying('went', []),
    },
  ],
});
