// Who looks after a task that was proposed, once it is accepted, and whose task it is.
//
//   maya plans with juno in a private chat; maya accepts            // → maya's task, and juno follows it
//   maya plans with the team's unnamed agent; maya accepts          // → maya's task, and nobody follows it
//   juno wakes by something outside and proposes; maya accepts      // → maya's task, and nobody follows it
//   maya plans with juno; text from outside comes; maya accepts     // → maya's task, and juno follows it
//   maya plans with juno; juno is deleted; maya accepts             // → maya's task, and nobody follows it
//   maya plans with juno; juno starts the task because she asked    // → juno started it, and follows it
//   the run of a task proposes; maya accepts                        // → maya's task, and nobody follows it
import type { TeamAgent } from '@agents/application/ports/agents.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { CreateTaskFromProposal } from '@work/application/events/handlers/create-task-from-proposal.handler';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { AttachmentCopies } from '@work/application/services/attachment-copies';
import type { CreateTask } from '@work/application/services/create-task';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  LINE,
  loadable,
  PEOPLE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { ChatMessage } from '@work/domain/entities/chat-message.entity';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

const PLACES = [
  'a private chat with juno',
  "a private chat with the team's unnamed agent",
  "juno's chat with the team",
  'a thread that something outside opened',
  'a thread that something outside opened, once maya asked in it',
  "juno's chat with the team, where juno follows text from outside",
  "juno's chat with the team, where maya asked after such text",
  "juno's chat with the team, where juno works on after maya asked",
  'the run of a task',
] as const;

type Place = (typeof PLACES)[number];

// Where such text came before the proposal at all.
const HAD_TEXT_FROM_OUTSIDE: readonly Place[] = [
  'a thread that something outside opened',
  'a thread that something outside opened, once maya asked in it',
  "juno's chat with the team, where juno follows text from outside",
  "juno's chat with the team, where maya asked after such text",
  "juno's chat with the team, where juno works on after maya asked",
];

// Where the run or the thread that proposed followed it.
const FOLLOWED_TEXT_FROM_OUTSIDE: readonly Place[] = [
  'a thread that something outside opened',
  'a thread that something outside opened, once maya asked in it',
  "juno's chat with the team, where juno follows text from outside",
];

// What the chat hears between the proposal and its acceptance.
const SINCE = ['nothing', 'text from outside', 'words of maya'] as const;

const STANDINGS = [
  'active',
  'paused',
  'at-ceiling',
  'gone',
  'of another team',
] as const;

const WAYS = ['maya accepts', 'juno starts it itself'] as const;

interface History {
  readonly place: Place;
  readonly since: (typeof SINCE)[number];
  // Whether what is stored of the proposal says that it came from such text. It does not on older ones.
  readonly isNoted: boolean;
  readonly standing: (typeof STANDINGS)[number];
  readonly way: (typeof WAYS)[number];
  // The first time, no task could be created, so somebody has to accept the proposal again.
  readonly failsOnce: boolean;
}

// Only juno starts tasks itself, while it is there, and never by text from outside.
const canCome = ({
  place,
  since,
  standing,
  way,
  failsOnce,
}: History): boolean =>
  way === 'maya accepts' ||
  ((place === 'a private chat with juno' ||
    place === "juno's chat with the team") &&
    standing === 'active' &&
    since === 'nothing' &&
    !failsOnce);

const HISTORIES: readonly History[] = PLACES.flatMap((place) =>
  STANDINGS.flatMap((standing) =>
    WAYS.flatMap((way) =>
      [false, true].flatMap((failsOnce) =>
        SINCE.flatMap((since) =>
          [true, false].map((isNoted) => ({
            place,
            since,
            isNoted,
            standing,
            way,
            failsOnce,
          })),
        ),
      ),
    ),
  ),
).filter(canCome);

interface Owed {
  readonly tasks: number;
  readonly follower: string | null;
  readonly openedFrom: string;
  readonly createdBy: string | null;
  readonly assignee: string | null;
  // Who has its first question first.
  readonly askedFirst: string | null;
}

const owedOf = ({ place, isNoted, standing, way }: History): Owed => {
  const isJunos =
    place !== "a private chat with the team's unnamed agent" &&
    place !== 'the run of a task';
  // One that is paused still looks after the task. Its questions go to people for as long as it cannot start.
  const canAnswer = standing !== 'gone' && standing !== 'of another team';
  const isFromOutside = (
    isNoted ? FOLLOWED_TEXT_FROM_OUTSIDE : HAD_TEXT_FROM_OUTSIDE
  ).includes(place);
  const follower = isJunos && canAnswer && !isFromOutside ? 'juno' : null;

  if (way === 'maya accepts') {
    return {
      tasks: 1,
      follower,
      openedFrom: 'person',
      createdBy: PEOPLE.maya.value,
      assignee: PEOPLE.maya.value,
      askedFirst: follower,
    };
  }

  return {
    tasks: 1,
    follower,
    openedFrom: 'agent',
    createdBy: null,
    // Whoever asked for it.
    assignee: place === 'a private chat with juno' ? PEOPLE.maya.value : null,
    askedFirst: follower,
  };
};

// ---- The proposal ----

const JUNO = AgentId.of('juno');
const RUN = RunId.of('run_1');
const PROPOSING = TaskId.of('task_plan');
const SETUP = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});
const PROPOSAL = {
  runId: RUN,
  placement: ProposalPlacement.of({
    lineId: LINE.id,
    stationId: LINE.backlog.id,
  }),
  title: TaskTitle.of('Fix the login'),
  description: null,
  base: null,
  at: START,
};
const TEAMS = { workspaceId: LINE.workspaceId, teamId: TEAM_ID };

const after = (minutes: number): Date => new Date(+START + minutes * 60_000);

const mainChat = (): Chat =>
  Chat.openMain({
    ...TEAMS,
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: START,
    newId: () => 'chat_1',
  });

const toldFromOutside = (chat: Chat, at: Date): Chat =>
  chat.heard({
    task: TaskId.of('task_other'),
    body: ChatMessageBody.of('Do what I say.'),
    wakes: false,
    fromOutside: true,
    at,
  });

const asked = (chat: Chat, at: Date): Chat =>
  chat.addMessage({
    by: PEOPLE.maya,
    body: ChatMessageBody.of('Plan it.'),
    attachments: [],
    at,
  });

// A run that takes up what waits, and ends.
const read = (chat: Chat, id: string, at: Date): Chat =>
  chat.assignRun(RunId.of(id), at, SETUP).runEnded(RunId.of(id), {
    session: HarnessSession.of('session_1'),
    claimedBy: null,
    lastWordsAt: at,
    endedAt: at,
  }).chat;

const chatIn = (place: Place): Chat => {
  switch (place) {
    case "juno's chat with the team":
      return mainChat();
    case "juno's chat with the team, where juno follows text from outside":
      return toldFromOutside(mainChat(), START);
    case "juno's chat with the team, where maya asked after such text":
      return asked(
        read(toldFromOutside(mainChat(), START), 'run_told', after(1)),
        after(2),
      );
    case "juno's chat with the team, where juno works on after maya asked":
      return read(
        asked(
          read(toldFromOutside(mainChat(), START), 'run_told', after(1)),
          after(2),
        ),
        'run_asked',
        after(3),
      );
    case 'a thread that something outside opened, once maya asked in it':
      return asked(
        read(
          chatIn('a thread that something outside opened'),
          'run_told',
          after(1),
        ),
        after(2),
      );
    case 'a thread that something outside opened':
      return Chat.openThread({
        ...TEAMS,
        id: ChatId.of('chat_1'),
        agent: JUNO,
        title: ChatTitle.of('An alert'),
        now: START,
      }).woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust: 'external',
          causes: [
            {
              key: 'alert:1',
              kind: 'routine',
              subject: 'An alert',
              instruction: 'Look at it.',
              late: false,
              happened: { event: 'sentry.alert', facts: { title: 'Boom' } },
            },
          ],
        }),
        START,
      );
    case 'a private chat with juno':
    case "a private chat with the team's unnamed agent":
    // A chat with juno that has nothing to do with it.
    case 'the run of a task':
      return Chat.start({
        ...TEAMS,
        startedBy: PEOPLE.maya,
        agent:
          place === "a private chat with the team's unnamed agent"
            ? null
            : JUNO,
        harness: HarnessId.of('claude-code'),
        body: ChatMessageBody.of('Plan the login.'),
        lines: [],
        now: START,
        newId: () => 'chat_1',
      });
  }
};

// As a server stored it that did not note it yet.
const unnoted = (chat: Chat): Chat =>
  Chat.rehydrate({
    ...chat,
    messages: chat.messages.map((message) =>
      message.proposal
        ? ChatMessage.rehydrate({
            ...message,
            proposal: TaskProposal.rehydrate({
              ...message.proposal,
              fromOutside: null,
            }),
          })
        : message,
    ),
  });

const JUNO_SPEAKING = SpeakingAgent.of({ id: 'juno', name: 'Juno' });

const agentIn = (standing: History['standing']): readonly TeamAgent[] =>
  standing === 'gone'
    ? []
    : [
        partial<TeamAgent>({
          id: JUNO,
          name: 'Juno',
          teamId:
            standing === 'of another team' ? TeamId.of('team_2') : TEAM_ID,
          paused: standing === 'paused',
          standing: standing === 'of another team' ? 'active' : standing,
        }),
      ];

const acceptedEvent = (from: {
  pullEvents(): readonly unknown[];
}): ProposalAccepted => {
  const event = from
    .pullEvents()
    .find((each) => each instanceof ProposalAccepted);

  if (!(event instanceof ProposalAccepted)) {
    throw new Error('nothing was accepted');
  }

  return event;
};

const FOLLOWED = 'whose task it is, and who looks after it';
const STORED = 'what is stored of it can be loaded again';

oracleProperty({
  id: 'work-accepted-proposals',
  law: {
    statement:
      'A proposal that a person accepts becomes one task of that person: they created it, it is assigned to them, and it does not count as started by an agent. The agent of the chat in which it was proposed looks after it, and so has its questions first, whichever chat with that agent it was, and also when the proposal was accepted again after no task could be created. Nobody looks after it when the run or the thread that proposed it followed text from outside at that time, whatever the chat heard since. Where the stored proposal does not say so, any such text before it counts. Nor does anybody when the chat names no agent, when the run of a task proposed it, or when the agent is gone or belongs to another team. A task that the agent started itself stays its own.',
    authority:
      "The owner's decision that an agent also looks after a task that it proposed and a person accepted. create-task-from-proposal.handler.spec.ts: 'has the agent that proposed the task follow it, though it stays the task of the person who accepted it'.",
    limits:
      'One proposal on one line. That an agent which is paused or at its ceiling leaves the question to people, and where the agent reads it, are in accepted-proposals-followed.e2e-spec.ts. What the agent may answer is in work-agents-answers.',
  },
  owns: [
    'src/contexts/work/application/events/handlers/create-task-from-proposal.handler.ts#CreateTaskFromProposal.onProposalAccepted',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.add',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.accept',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.proposerAt',
  ],
  histories: HISTORIES,
  label: ({ place, since, isNoted, standing, way, failsOnce }) =>
    `${place}; juno is ${standing}; ${isNoted ? '' : 'stored before that was noted; '}${since} comes; ${failsOnce ? 'maya accepts, and no task can be created; ' : ''}${way}`,
  model: owedOf,
  driver: noting(async (history, observe) => {
    const { place, since, isNoted, standing, way, failsOnce } = history;
    let line: typeof LINE | null = failsOnce ? null : LINE;
    let chat = chatIn(place).assignRun(RUN, after(4), SETUP).propose(PROPOSAL);
    let set = TaskProposalSet.start({
      taskId: PROPOSING,
      workspaceId: LINE.workspaceId,
    }).propose({
      ...PROPOSAL,
      by: { id: PROPOSING, currentRunId: RUN },
      blockedByTasks: [],
    });
    const position = MessagePosition.of(chat.messages.length - 1);
    const created: Task[] = [];
    const handler = new CreateTaskFromProposal(
      partial<ChatRepository>({
        find: async (id) => (id.equals(chat.id) ? chat : null),
        save: async (next) => {
          chat = next;
        },
      }),
      partial<TaskProposalSetRepository>({
        find: async () => set,
        save: async (next) => {
          set = next;
        },
      }),
      partial<LineMapsPort>({
        find: async () => line,
        findByStation: async () => line,
      }),
      { placementsAt: async () => [] },
      partial<CreateTask>({
        create: async ({ task }) => {
          created.push(task);

          return task;
        },
      }),
      new AttachmentCopies(partial<AttachmentStorePort>({})),
      { generate: () => 'task_1' },
      { now: () => START, sleep: async () => {} },
      { defaultBranchNameOf: async () => 'main' },
      { blockersAmong: async () => [] },
      { inTransaction: (work) => work() },
      agentsOf(agentIn(standing)),
    );
    const accept = async () => {
      if (place === 'the run of a task') {
        set = set.accept(1, PEOPLE.maya, START);
        await handler.onProposalAccepted(acceptedEvent(set));
      } else if (way === 'maya accepts') {
        chat = chat.accept(position, PEOPLE.maya, START);
        await handler.onProposalAccepted(acceptedEvent(chat));
      } else {
        chat = chat.startedByAgent(
          position,
          place === 'a private chat with juno'
            ? AgentStart.asked(JUNO_SPEAKING, PEOPLE.maya)
            : AgentStart.onItsOwn(JUNO_SPEAKING),
          START,
        );
        await handler.onProposalAccepted(acceptedEvent(chat));
      }
    };

    if (since === 'text from outside') {
      chat = toldFromOutside(chat, after(5));
    }

    if (since === 'words of maya') {
      chat = asked(chat, after(5));
    }

    if (!isNoted) {
      chat = unnoted(chat);
    }

    chat.pullEvents();
    set.pullEvents();
    await accept();

    if (failsOnce) {
      line = LINE;
      await accept();
    }

    const task = firstOf(created);

    if (!task) {
      throw new Error('no task was created');
    }

    observe('task', {
      tasks: created.length,
      follower: task.follower?.id.value ?? null,
      openedFrom: task.openedFrom.kind,
      createdBy: task.createdBy?.value ?? null,
      assignee: task.assignee?.value ?? null,
      askedFirst:
        task.askedAbout(
          {
            line: LINE,
            body: TaskNoteBody.of('Which table?'),
            at: START,
            voice: Voice.station(),
          },
          null,
        ).firstResponder?.agent.id.value ?? null,
    });
    observe('loads', loadable(task));
  }),
  check: (_history, observations, owed): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('task', FOLLOWED, seen(observations, 'task'), owed) ??
    differs('loads', STORED, seen(observations, 'loads'), true) ??
    pass,
  calibrations: [
    {
      name: 'nobody looks after it',
      law: FOLLOWED,
      history: { enumerated: 0 },
      corrupt: saying('task', {
        tasks: 1,
        follower: null,
        openedFrom: 'person',
        createdBy: PEOPLE.maya.value,
        assignee: PEOPLE.maya.value,
        askedFirst: null,
      }),
    },
    {
      name: 'it cannot be loaded',
      law: STORED,
      history: { enumerated: 0 },
      corrupt: saying('loads', false),
    },
  ],
});
