// An agent has several chats. What does it find of the others, and where does what it makes go?
//
//   in the thread for a question, it looks for older words   // → those of the main chat and of each question too
//   in the main chat                                         // → those of the threads for questions too
//   in a thread that a person started                        // → those of the main chat, and no question's
//   in a thread about something outside                      // → only its own, as strangers can read along
//   a task that it proposed for a question is completed      // → the main chat hears of it
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { TellChatOfTaskEnding } from '@work/application/events/handlers/tell-chat-of-task-ending.handler';
import type { ChatRepliesPort } from '@work/application/ports/chat-replies.port';
import type { AgentToolContext } from '@work/application/services/agent-tools/agent-tool';
import { SearchConversationTool } from '@work/application/services/agent-tools/search-conversation.tool';
import {
  mainsAmong,
  standInsAmong,
} from '@work/application/services/main-chat-stand-ins.fake-spec';
import { artifactHomeOf } from '@work/application/services/shared-main-chat';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ArtifactAccess } from '@work/domain/services/artifact-access';
import { ArtifactPublishing } from '@work/domain/services/artifact-publishing';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

import {
  type ChatName,
  CHATS,
  chatNamed,
  NOW,
  TEAM,
  WORKSPACE,
} from './agent-chats-at-once';
import { noting, saying, seen } from './histories';

interface History {
  readonly here: ChatName;
  readonly there: readonly ChatName[];
}

const choicesOf = (names: readonly ChatName[]): (readonly ChatName[])[] =>
  names.reduce<(readonly ChatName[])[]>(
    (all, name) => [...all, ...all.map((each) => [...each, name])],
    [[]],
  );

const HISTORIES: readonly History[] = CHATS.flatMap((here) =>
  choicesOf(CHATS.filter((each) => each !== here)).map((there) => ({
    here,
    there,
  })),
);

// ---- What must become of it ----

interface Outcome {
  // Whose older words it finds.
  readonly finds: readonly ChatName[];
  // Whose artifacts it can use.
  readonly uses: readonly ChatName[];
  readonly publishesIn: ChatName;
  readonly tellsEnding: ChatName;
}

type Shared = Exclude<ChatName, 'private' | 'outside'>;

const FINDS: Record<ChatName, readonly ChatName[]> = {
  main: ['main', 'question', 'other question'],
  question: ['main', 'question', 'other question'],
  'other question': ['main', 'question', 'other question'],
  talk: ['main', 'talk'],
  outside: ['outside'],
  private: ['private'],
};

// The chat whose artifacts it adds to.
const HOMES: Record<Shared, ChatName> = {
  main: 'main',
  question: 'main',
  'other question': 'main',
  talk: 'main',
};

const isShared = (name: ChatName): name is Shared => name in HOMES;

const owed = ({ here, there }: History): Outcome => {
  const all = CHATS.filter((each) => each === here || there.includes(each));
  const mainIfThere = (wanted: boolean): ChatName =>
    wanted && all.includes('main') ? 'main' : here;

  return {
    finds: FINDS[here].filter((each) => all.includes(each)),
    // What is in a private chat is its person's. Where strangers read along, it uses what it published there.
    uses: all.filter((each) =>
      here === 'outside'
        ? each === 'outside'
        : each !== 'private' || here === 'private',
    ),
    publishesIn: mainIfThere(isShared(here)),
    tellsEnding: mainIfThere(here === 'question' || here === 'other question'),
  };
};

// ---- What becomes of it ----

const isName = (value: string): value is ChatName =>
  CHATS.some((each) => each === value);

const inOrder = (ids: readonly string[]): readonly ChatName[] =>
  CHATS.filter((each) => ids.includes(each));

const lived = async ({ here, there }: History) => {
  const chats = new Map<string, Chat>(
    [here, ...there].map((name) => [name, chatNamed(name, null)]),
  );
  const find: ChatRepository['find'] = async (id) =>
    chats.get(id.value) ?? null;
  const all = () => chats.values();
  const mains = mainsAmong(all);
  const chat = chats.get(here);

  if (!chat) {
    throw new Error('It is not there');
  }

  let searched: readonly string[] = [];

  await new SearchConversationTool(
    { find },
    mains,
    partial<ChatRepliesPort>({
      search: async (places) => {
        searched = places.map(({ id }) => id.value);

        return [];
      },
    }),
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
  ).call(
    partial<AgentToolContext>({
      runId: RunId.of('run_1').value,
      agentId: chat.scope.agent?.value,
      workspaceId: WORKSPACE.value,
      chatId: chat.id.value,
      teamId: TEAM.value,
      requester: null,
    }),
    { words: 'friday' },
  );

  const told: string[] = [];

  await new TellChatOfTaskEnding(
    partial<ChatRepository>({
      find,
      save: async (saved: Chat) => {
        told.push(saved.id.value);
      },
    }),
    { inTransaction: (work) => work() },
    standInsAmong(all),
  ).on(
    new TaskEndingReported(
      TaskId.of('task_1'),
      WORKSPACE,
      chat.id,
      TaskEnding.of({
        task: TaskId.of('task_1'),
        title: TaskTitle.of('Back off'),
        state: 'completed',
        pullRequests: [],
      }),
      NOW,
    ),
  );

  const uses = await Promise.all(
    [...chats.values()].map(async (each) =>
      ArtifactAccess.usableIn(
        {
          audience: ArtifactPublishing.audienceOf(each),
          chatId: await artifactHomeOf(each, mains),
        },
        chat,
      )
        ? [each.id.value]
        : [],
    ),
  );

  return {
    finds: inOrder(searched),
    searchedOnce: new Set(searched).size === searched.length,
    uses: inOrder(uses.flat()),
    publishesIn: (await artifactHomeOf(chat, mains)).value,
    tellsEnding: told.filter(isName).join(', '),
  };
};

oracleProperty({
  id: 'agent-chats-know-each-other',
  law: {
    statement:
      'The main chat and the threads for questions know the same: from each of them the agent finds the words of all of them. What a thread for a question publishes is the main chat’s, and the main chat hears how a task ended that was proposed there. A thread that a person started finds the words of the main chat and publishes there, but hears of its own tasks itself. A thread about something outside, and a private chat, have only their own.',
    authority:
      "ChatScope.sharesWithMain: 'Its artifacts and the words of the main chat are for the same people. A thread of another service can have people from outside the team in it.' ChatScope.standsInForMain: 'its agent hears in the main chat what becomes of its tasks'. SearchConversationTool: 'In a thread of your team, also those of your main conversation. There, and in a thread for a question of a task, also those of all such threads'. ArtifactAccess: 'Where people from outside the team can read along, that is only what was published there.' MainChatStandIns.holderOf: 'that hears about it, when this chat opens or proposes it'.",
    limits:
      'One agent, at most one chat of each kind and two questions, and no text of the messages: which chats are read, not what is found in them.',
  },
  owns: [
    'src/contexts/work/domain/value-objects/chat-scope.vo.ts#ChatScope.sharesWithMain',
    'src/contexts/work/domain/value-objects/chat-scope.vo.ts#ChatScope.staysInTeam',
    'src/contexts/work/domain/value-objects/chat-scope.vo.ts#ChatScope.standsInForMain',
    'src/contexts/work/application/services/agent-tools/search-conversation.tool.ts#SearchConversationTool.readFrom',
    'src/contexts/work/application/events/handlers/tell-chat-of-task-ending.handler.ts#TellChatOfTaskEnding.on',
  ],
  histories: HISTORIES,
  label: ({ here, there }) =>
    `in ${here}, beside ${there.join(', ') || 'no other chat'}`,
  resolve: (history: History) => history,
  model: (history) => ({ ...owed(history), searchedOnce: true }),
  driver: noting(async (history, observe) => {
    observe('outcome', await lived(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'each chat knows what is its own',
      seen(observations, 'outcome'),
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
      name: 'nobody is told',
      law: 'each chat knows what is its own',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
