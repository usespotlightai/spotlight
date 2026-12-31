// Who looks after a task that was proposed, once it is accepted, and whose task it is.
//
//   maya plans with juno in a private chat; maya accepts            // → maya's task, and juno follows it
//   maya plans with the team's unnamed agent; maya accepts          // → maya's task, and nobody follows it
//   juno wakes by something outside and proposes; maya accepts      // → maya's task, and juno may only answer for it
//   juno follows text from outside in its private chat with maya,
//     and proposes; maya accepts                                    // → maya's task, and nobody follows it
//   maya plans with juno; text from outside comes; maya accepts     // → maya's task, and juno follows it
//   maya plans with juno; juno is deleted; maya accepts             // → maya's task, and nobody follows it
//   juno proposes by text from outside; maya asks for another one,
//     which replaces it; maya accepts                               // → maya's task, and juno may only answer for it
//   maya plans with juno; juno starts the task because she asked    // → juno started it, and follows it
//   maya asks juno in a thread that something outside opened;
//     juno starts the task                                          // → juno started it, and follows it, as today
//   juno looks back at a completed task and proposes; maya accepts // → maya's task, and juno follows it
//   juno wakes for a question while its chat with the team follows
//     text from outside, and proposes; maya accepts                 // → maya's task, and juno may only answer for it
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
import { withoutAgent } from '@work/domain/aggregates/chat-without-agent.fake-spec';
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
import { TaskBranchTakenError } from '@work/domain/exceptions/task-branch-taken.error';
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
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

const PLACES = [
  'a private chat with juno',
  'a private chat with juno, where juno follows text from outside',
  "a private chat with the team's unnamed agent",
  "juno's chat with the team",
  "juno's chat with the team, where juno looks back at a completed task",
  'a thread that something outside opened',
  'a thread that something outside opened, once maya asked in it',
  "juno's chat with the team, where juno follows text from outside",
  "juno's chat with the team, where maya asked after such text",
  "juno's chat with the team, where juno works on after maya asked",
  'the run of a task',
  'the thread for a question of a task',
  'such a thread, while juno follows text from outside in its chat with the team',
] as const;

type Place = (typeof PLACES)[number];

// Where such text came before the proposal at all.
const HAD_TEXT_FROM_OUTSIDE: readonly Place[] = [
  'a private chat with juno, where juno follows text from outside',
  'a thread that something outside opened',
  'a thread that something outside opened, once maya asked in it',
  "juno's chat with the team, where juno follows text from outside",
  "juno's chat with the team, where maya asked after such text",
  "juno's chat with the team, where juno works on after maya asked",
  'such a thread, while juno follows text from outside in its chat with the team',
];

// Where the run or the thread that proposed followed it.
const FOLLOWED_TEXT_FROM_OUTSIDE: readonly Place[] = [
  'a private chat with juno, where juno follows text from outside',
  'a thread that something outside opened',
  'a thread that something outside opened, once maya asked in it',
  "juno's chat with the team, where juno follows text from outside",
  'such a thread, while juno follows text from outside in its chat with the team',
];

// What the chat hears between the proposal and its acceptance.
const SINCE = ['nothing', 'text from outside', 'words of maya'] as const;

// What an earlier run of the chat proposed.
const EARLIER = [
  'nothing',
  'one, which stays open',
  'one that this one replaces',
  'one that maya dismissed and this one replaces',
  'one that a second one replaced, which this one replaces',
  'two, of which this one replaces the second',
  'two, which this one both replaces',
] as const;

const NAMES_AN_EARLIER_ONE: readonly (typeof EARLIER)[number][] = [
  'one that this one replaces',
  'one that maya dismissed and this one replaces',
  'one that a second one replaced, which this one replaces',
  'two, of which this one replaces the second',
  'two, which this one both replaces',
];

const WITH_EARLIER: readonly Place[] = [
  'a private chat with juno',
  "juno's chat with the team",
  "juno's chat with the team, where juno follows text from outside",
  "juno's chat with the team, where maya asked after such text",
  "juno's chat with the team, where juno works on after maya asked",
  'a thread that something outside opened, once maya asked in it',
];

// Which proposals say, as they are stored, whether they came from such text. Older ones do not.
const NOTED = ['all', 'only the new one', 'none'] as const;

// How the first try to create the task ends.
const FIRST_TRIES = [
  'creates it',
  'finds no line',
  'is refused midway',
  'breaks off midway',
] as const;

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
  readonly earlier: (typeof EARLIER)[number];
  readonly noted: (typeof NOTED)[number];
  readonly standing: (typeof STANDINGS)[number];
  readonly way: (typeof WAYS)[number];
  readonly firstTry: (typeof FIRST_TRIES)[number];
}

// Only juno starts tasks itself, while it is there, and never in a run that follows text from outside. It can in one
// that works for a person again, also in a thread that such text opened.
const STARTS_IN: readonly Place[] = [
  'the thread for a question of a task',
  'a private chat with juno',
  "juno's chat with the team",
  "juno's chat with the team, where maya asked after such text",
  "juno's chat with the team, where juno works on after maya asked",
  'a thread that something outside opened, once maya asked in it',
];

const canCome = ({
  place,
  since,
  earlier,
  noted,
  standing,
  way,
  firstTry,
}: History): boolean =>
  (way === 'maya accepts' ||
    (STARTS_IN.includes(place) &&
      standing === 'active' &&
      since === 'nothing' &&
      (firstTry === 'creates it' || firstTry === 'breaks off midway'))) &&
  (earlier === 'nothing'
    ? noted !== 'only the new one'
    : WITH_EARLIER.includes(place) &&
      standing === 'active' &&
      firstTry === 'creates it');

const HISTORIES: readonly History[] = PLACES.flatMap((place) =>
  STANDINGS.flatMap((standing) =>
    WAYS.flatMap((way) =>
      FIRST_TRIES.flatMap((firstTry) =>
        SINCE.flatMap((since) =>
          EARLIER.flatMap((earlier) =>
            NOTED.map((noted) => ({
              place,
              since,
              earlier,
              noted,
              standing,
              way,
              firstTry,
            })),
          ),
        ),
      ),
    ),
  ),
).filter(canCome);

interface Owed {
  readonly tasks: number;
  readonly follower: string | null;
  // The follower may only read, propose and answer for it.
  readonly onlyAnswers: boolean;
  readonly openedFrom: string;
  readonly createdBy: string | null;
  readonly assignee: string | null;
  // Who has its first question first.
  readonly askedFirst: string | null;
}

// Where the run that proposes works for maya.
const ASKED_BY_MAYA: readonly Place[] = [
  'a private chat with juno',
  "juno's chat with the team, where maya asked after such text",
  'a thread that something outside opened, once maya asked in it',
];

// What takes the place of a proposal has its origin too, whoever asked for the new one.
const isFromOutside = ({ place, earlier, noted }: History): boolean => {
  const had = HAD_TEXT_FROM_OUTSIDE.includes(place);

  if (noted === 'none') {
    return had;
  }

  // Juno proposed the second one for maya, and it replaced nothing.
  const replacesACleanOne =
    noted === 'all' &&
    earlier === 'two, of which this one replaces the second' &&
    place === "juno's chat with the team, where juno works on after maya asked";

  return (
    FOLLOWED_TEXT_FROM_OUTSIDE.includes(place) ||
    (had && NAMES_AN_EARLIER_ONE.includes(earlier) && !replacesACleanOne)
  );
};

const owedOf = (history: History): Owed => {
  const { place, standing, way } = history;
  const isJunos =
    place !== "a private chat with the team's unnamed agent" &&
    place !== 'the run of a task';
  // One that is paused still looks after the task. Its questions go to people for as long as it cannot start.
  const canAnswer = standing !== 'gone' && standing !== 'of another team';
  const fromOutside = isFromOutside(history);
  // It answers for such a task where the team reads it, and nothing planned in private goes there.
  const staysPrivate = place.startsWith('a private chat') && fromOutside;
  const follower = isJunos && canAnswer && !staysPrivate ? 'juno' : null;

  if (way === 'maya accepts') {
    return {
      tasks: 1,
      follower,
      onlyAnswers: follower !== null && fromOutside,
      openedFrom: 'person',
      createdBy: PEOPLE.maya.value,
      assignee: PEOPLE.maya.value,
      askedFirst: follower,
    };
  }

  // It follows what it started, wherever the proposal came from.
  return {
    tasks: 1,
    follower: 'juno',
    onlyAnswers: false,
    openedFrom: 'agent',
    createdBy: null,
    // Whoever asked for it.
    assignee: ASKED_BY_MAYA.includes(place) ? PEOPLE.maya.value : null,
    askedFirst: 'juno',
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

type Proposes = (chat: Chat, run: RunId) => Chat;

const nothing: Proposes = (chat) => chat;

// A run that takes up what waits, and ends.
const read = (
  chat: Chat,
  id: string,
  at: Date,
  proposes: Proposes = nothing,
): Chat =>
  proposes(chat.assignRun(RunId.of(id), at, SETUP), RunId.of(id)).runEnded(
    RunId.of(id),
    {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: at,
      endedAt: at,
    },
  ).chat;

const proposing =
  (replaces: readonly number[] = []): Proposes =>
  (chat, runId) =>
    chat.propose({ ...PROPOSAL, runId, replaces });

interface EarlierProposals {
  // By the first and by the last run before this one.
  readonly first: Proposes;
  readonly second: Proposes;
  // The numbers of those that this one replaces.
  readonly replaced: readonly number[];
}

const EARLIER_ONES: Readonly<Record<History['earlier'], EarlierProposals>> = {
  nothing: { first: nothing, second: nothing, replaced: [] },
  'one, which stays open': {
    first: proposing(),
    second: nothing,
    replaced: [],
  },
  'one that this one replaces': {
    first: proposing(),
    second: nothing,
    replaced: [1],
  },
  'one that maya dismissed and this one replaces': {
    first: (chat, run) => {
      const proposed = proposing()(chat, run);

      return proposed.dismiss(
        MessagePosition.of(proposed.messages.length - 1),
        PEOPLE.maya,
        START,
      );
    },
    second: nothing,
    replaced: [1],
  },
  'one that a second one replaced, which this one replaces': {
    first: proposing(),
    second: proposing([1]),
    replaced: [2],
  },
  'two, of which this one replaces the second': {
    first: proposing(),
    second: proposing(),
    replaced: [2],
  },
  'two, which this one both replaces': {
    first: proposing(),
    second: proposing(),
    replaced: [2, 1],
  },
};

const chatIn = (place: Place, earlier: History['earlier']): Chat => {
  const { first, second } = EARLIER_ONES[earlier];
  const both: Proposes = (chat, run) => second(first(chat, run), run);

  switch (place) {
    case "juno's chat with the team, where maya asked after such text":
      return asked(
        read(toldFromOutside(mainChat(), START), 'run_told', after(1), both),
        after(2),
      );
    case "juno's chat with the team, where juno works on after maya asked":
      return read(
        asked(
          read(toldFromOutside(mainChat(), START), 'run_told', after(1), first),
          after(2),
        ),
        'run_asked',
        after(3),
        second,
      );
    case 'a thread that something outside opened, once maya asked in it':
      return asked(
        read(
          opened('a thread that something outside opened'),
          'run_told',
          after(1),
          both,
        ),
        after(2),
      );
    case 'a private chat with juno, where juno follows text from outside':
      return toldFromOutside(
        read(opened('a private chat with juno'), 'run_asked', after(1)),
        after(2),
      );
    case 'a private chat with juno':
      return earlier === 'nothing'
        ? opened(place)
        : asked(read(opened(place), 'run_before', after(1), both), after(2));
    case "juno's chat with the team":
    case "juno's chat with the team, where juno looks back at a completed task":
    case "juno's chat with the team, where juno follows text from outside":
    case 'a thread that something outside opened':
    case "a private chat with the team's unnamed agent":
    case 'the run of a task':
    case 'the thread for a question of a task':
    case 'such a thread, while juno follows text from outside in its chat with the team':
      return earlier === 'nothing'
        ? opened(place)
        : read(opened(place), 'run_before', after(1), both);
  }
};

const opened = (
  place: Exclude<
    Place,
    | 'a private chat with juno, where juno follows text from outside'
    | "juno's chat with the team, where maya asked after such text"
    | "juno's chat with the team, where juno works on after maya asked"
    | 'a thread that something outside opened, once maya asked in it'
  >,
): Chat => {
  switch (place) {
    case "juno's chat with the team":
      return mainChat();
    case "juno's chat with the team, where juno follows text from outside":
      return toldFromOutside(mainChat(), START);
    case "juno's chat with the team, where juno looks back at a completed task":
      return mainChat().woken(
        ChatWakeUp.of({
          reference: 'wake_look',
          trust: 'internal',
          causes: [
            {
              kind: 'team-task-ended',
              subject: 'Remove the old login',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
        }),
        START,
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
    case 'the thread for a question of a task':
    case 'such a thread, while juno follows text from outside in its chat with the team':
      return Chat.openThread({
        ...TEAMS,
        id: ChatId.of('chat_1'),
        agent: JUNO,
        question: TaskQuestion.of(TaskId.of('task_other'), NotePosition.of(0)),
        title: ChatTitle.of('Which table?'),
        now: START,
      }).woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust:
            place === 'the thread for a question of a task'
              ? 'internal'
              : 'external',
          causes: [
            {
              key: 'task-asked:task_other:0',
              kind: 'task-asked',
              subject: 'Which table?',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
        }),
        START,
      );
    case 'a private chat with juno':
    case "a private chat with the team's unnamed agent":
    // A chat with juno that has nothing to do with it.
    case 'the run of a task': {
      const started = Chat.start({
        ...TEAMS,
        startedBy: PEOPLE.maya,
        agent: JUNO,
        harness: HarnessId.of('claude-code'),
        body: ChatMessageBody.of('Plan the login.'),
        lines: [],
        now: START,
        newId: () => 'chat_1',
      });

      return place === "a private chat with the team's unnamed agent"
        ? withoutAgent(started)
        : started;
    }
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

const failureOf = (firstTry: History['firstTry']): Error | null => {
  switch (firstTry) {
    case 'is refused midway':
      return new TaskBranchTakenError('fix-the-login');
    case 'breaks off midway':
      return new Error('the database went away');
    case 'creates it':
    case 'finds no line':
      return null;
  }
};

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
      'A proposal that a person accepts becomes one task of that person: they created it, it is assigned to them, and it does not count as started by an agent. The agent of the chat in which it was proposed looks after it, and so has its questions first, whichever chat with that agent it was, and also when the first try to create the task failed, before or midway, and a later one did not. The agent may only answer for it when the run or the thread that proposed it followed text from outside at that time, whatever the chat heard since, and nobody looks after it when that was in private. The thread for a question of a task counts as such a one when it opened while the main chat of its agent followed such text. A proposal that takes the place of an earlier one, also of a dismissed one, has the origin of that one too, whoever asked for it. Where the stored proposal does not say so, any such text before it counts. Nobody looks after a task when the chat names no agent, when the run of a task proposed it, or when the agent is gone or belongs to another team. A task that the agent started itself stays its own, and it looks after that one, also where it worked for a person in a thread that text from outside opened.',
    authority:
      "The owner's decision that an agent also looks after a task that it proposed and a person accepted, and on one that text from outside led it to propose: 'Yes, but only answer'. create-task-from-proposal.handler.spec.ts: 'has the agent that proposed the task follow it, though it stays the task of the person who accepted it'.",
    limits:
      'One proposal on one line, with up to two before it. That an agent which is paused or at its ceiling leaves the question to people, and where the agent reads it, are in accepted-proposals-followed.e2e-spec.ts. What the agent may answer is in work-agents-answers.',
  },
  owns: [
    'src/contexts/work/application/events/handlers/create-task-from-proposal.handler.ts#CreateTaskFromProposal.onProposalAccepted',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.add',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.accept',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.proposerAt',
  ],
  histories: HISTORIES,
  label: ({ place, since, earlier, noted, standing, way, firstTry }) =>
    `${place}; juno is ${standing}; it had proposed ${earlier}; noted on ${noted}; ${since} comes; ${way}; the first try ${firstTry}`,
  model: owedOf,
  driver: noting(async (history, observe) => {
    const { place, since, earlier, noted, standing, way, firstTry } = history;
    let line: typeof LINE | null = firstTry === 'finds no line' ? null : LINE;
    let failsWith = failureOf(firstTry);
    const before = chatIn(place, earlier);
    let chat = (noted === 'only the new one' ? unnoted(before) : before)
      .assignRun(RUN, after(4), SETUP)
      .propose({ ...PROPOSAL, replaces: EARLIER_ONES[earlier].replaced });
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
        findUnchanging: async (id) => (id.equals(chat.id) ? chat : null),
        save: async (next) => {
          chat = next;
        },
      }),
      partial<TaskProposalSetRepository>({
        find: async () => set,
        findLocked: async () => set,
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

          if (failsWith) {
            throw failsWith;
          }

          return task;
        },
      }),
      new AttachmentCopies(partial<AttachmentStorePort>({})),
      { generate: () => 'task_1' },
      { now: () => START, sleep: async () => {} },
      { defaultBranchNameOf: async () => 'main' },
      { blockersAmong: async () => [] },
      {
        inTransaction: async (work) => {
          const stored = created.length;

          try {
            return await work();
          } catch (error) {
            created.length = stored;
            throw error;
          }
        },
      },
      agentsOf(agentIn(standing)),
      { hasTaskFrom: async () => created.length > 0 },
    );
    const accept = (): ProposalAccepted => {
      if (place === 'the run of a task') {
        set = set.accept(1, PEOPLE.maya, START);

        return acceptedEvent(set);
      }

      chat =
        way === 'maya accepts'
          ? chat.accept(position, PEOPLE.maya, START)
          : chat.startedByAgent(
              position,
              ASKED_BY_MAYA.includes(place)
                ? AgentStart.asked(JUNO_SPEAKING, PEOPLE.maya)
                : AgentStart.onItsOwn(JUNO_SPEAKING),
              START,
            );

      return acceptedEvent(chat);
    };

    if (since === 'text from outside') {
      chat = toldFromOutside(chat, after(5));
    }

    if (since === 'words of maya') {
      chat = asked(chat, after(5));
    }

    if (noted === 'none') {
      chat = unnoted(chat);
    }

    chat.pullEvents();
    set.pullEvents();

    const event = accept();
    const breaksOff = await handler.onProposalAccepted(event).then(
      () => false,
      (error: unknown) => {
        if (firstTry !== 'breaks off midway' || error !== failsWith) {
          throw error;
        }

        return true;
      },
    );

    line = LINE;
    failsWith = null;

    if (breaksOff) {
      // The same event comes again.
      await handler.onProposalAccepted(event);
    } else if (firstTry !== 'creates it') {
      // The proposal is open again, so somebody accepts it again.
      await handler.onProposalAccepted(accept());
    }

    const task = firstOf(created);

    if (!task) {
      throw new Error('no task was created');
    }

    observe('task', {
      tasks: created.length,
      follower: task.follower?.id.value ?? null,
      onlyAnswers: task.followerOnlyAnswers,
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
        onlyAnswers: false,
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
