// Who looks after a new task, and what that agent wakes up for. A line can name a default agent.
//
//   the line names juno; a task opens; the run asks                     // → juno wakes up and has it first
//   the line names juno; a task opens; it is completed                  // → nobody wakes up
//   the line names juno; milo starts a task; the run asks               // → milo has it first, juno does not wake up
//   the line names juno; maya gives the task to milo; it is completed   // → milo wakes up, as for its own tasks
//   the line names juno, who is paused; the run asks                    // → people have it at once
//   the line names a juno that only another team has; the run asks      // → people have it, and nobody wakes up
//   the line names nobody; a task opens; it names juno; the run asks    // → people have it, and nobody wakes up
//   the line names juno; a task opens; it names milo; the run asks      // → juno has it first
//   the line names juno; maya opens a task; the run asks                // → juno has all its tools for it
//   the line names juno; something outside opens a task; the run asks   // → juno may only read, propose and answer
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { CreateTask } from '@work/application/services/create-task';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { FilesLoader } from '@work/application/services/files-loader.service';
import { lineAgentsOf } from '@work/application/services/line-agents.fake-spec';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { TaskQuestions } from '@work/application/services/task-questions.service';
import {
  LINE,
  loadable,
  PEOPLE,
  START,
  stationAt,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { LineMap } from '@work/domain/value-objects/line-map.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import type { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

const NAMES = ['nobody', 'juno'] as const;

// What the line names once the task is open.
const LATER = ['nobody', 'juno', 'milo'] as const;

const OWNERS = [
  'maya opens it',
  'juno starts it',
  'milo starts it',
  'maya opens it and gives it to milo',
  'maya opens it and gives it to juno',
  'maintenance files it',
  'something outside opens it',
  'something outside opens it, and maya gives it to juno',
  'maya accepts a proposal of a person’s chat',
  'maya accepts a proposal that text from outside led to',
  'maya accepts a proposal, and nothing tells what led to it',
] as const;

// What text from outside opened or led to, or can have.
const LED_FROM_OUTSIDE: ReadonlySet<(typeof OWNERS)[number]> = new Set([
  'something outside opens it',
  'maya accepts a proposal that text from outside led to',
  'maya accepts a proposal, and nothing tells what led to it',
] as const);

const STANDINGS = [
  'active',
  'paused',
  'at-ceiling',
  'gone',
  'gone once the task is open',
  'of another team',
] as const;

const HAPPENS = ['the run asks', 'the run fails', 'it is completed'] as const;

// Whom the line gives its tasks to. The second one has left the team.
const ASSIGNS = ['nobody', 'leon', 'zoe'] as const;

interface History {
  readonly assigns: (typeof ASSIGNS)[number];
  readonly names: (typeof NAMES)[number];
  readonly later: (typeof LATER)[number];
  readonly owner: (typeof OWNERS)[number];
  readonly standing: (typeof STANDINGS)[number];
  readonly happens: (typeof HAPPENS)[number];
}

// Only an agent that is there starts a task, or gets one.
const canCome = ({ owner, standing }: History): boolean =>
  !owner.includes('juno') ||
  standing === 'active' ||
  standing === 'gone once the task is open';

const HISTORIES: readonly History[] = NAMES.flatMap((names) =>
  LATER.flatMap((later) =>
    OWNERS.flatMap((owner) =>
      STANDINGS.flatMap((standing) =>
        HAPPENS.flatMap((happens) =>
          ASSIGNS.map((assigns): History => ({
            names,
            later,
            owner,
            standing,
            happens,
            assigns,
          })),
        ),
      ),
    ),
  ),
).filter(canCome);

interface Owed {
  readonly follower: string | null;
  // Which agents were asked to run. Each one costs a run, unless it is refused.
  readonly wakes: readonly string[];
  // Who has the question first. Null when people have it, and when there is none.
  readonly has: string | null;
  // Text from outside led to the task, so without a person the agent may only read, propose and answer.
  readonly onlyAnswers: boolean;
  // Whom the agent writes to. Everybody who may answer, when it is null.
  readonly assignee: string | null;
}

const owedOf = ({
  names,
  owner,
  standing,
  happens,
  assigns,
}: History): Owed => {
  const own = owner.includes('milo')
    ? 'milo'
    : owner.includes('juno')
      ? 'juno'
      : null;
  const isInTheTeam = standing !== 'gone' && standing !== 'of another team';
  const follower = own ?? (names === 'juno' && isInTheTeam ? 'juno' : null);
  const wakes = happens === 'it is completed' ? own : follower;

  return {
    follower,
    wakes: wakes ? [wakes] : [],
    has:
      happens === 'it is completed' ||
      (follower === 'juno' && standing !== 'active')
        ? null
        : follower,
    onlyAnswers:
      follower !== null && own === null && LED_FROM_OUTSIDE.has(owner),
    // Who opens a task has it.
    assignee: owner.startsWith('maya')
      ? 'maya'
      : names === 'juno' && assigns === 'leon'
        ? 'leon'
        : null,
  };
};

const SPEAKING = {
  juno: SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' }),
  milo: SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' }),
} as const;

const NAMED: Readonly<Record<string, string>> = {
  agent_juno: 'juno',
  agent_milo: 'milo',
};

const teamAgent = (key: 'juno' | 'milo', teamId: TeamId): TeamAgent =>
  partial<TeamAgent>({
    id: AgentId.of(`agent_${key}`),
    key,
    name: SPEAKING[key].name,
    teamId,
  });

const agentsIn = (
  standing: History['standing'],
  isOpen: boolean,
): readonly TeamAgent[] => [
  teamAgent('milo', TEAM_ID),
  ...(standing === 'gone' ||
  (standing === 'gone once the task is open' && isOpen)
    ? []
    : [
        teamAgent(
          'juno',
          standing === 'of another team' ? TeamId.of('team_2') : TEAM_ID,
        ),
      ]),
];

const refusalOf = (
  agent: AgentId,
  standing: History['standing'],
): 'paused' | 'at-ceiling' | 'gone' | null => {
  if (agent.value !== 'agent_juno' || standing === 'active') {
    return null;
  }

  return standing === 'paused' || standing === 'at-ceiling' ? standing : 'gone';
};

const naming = (
  names: History['later'],
  assigns: History['assigns'],
): LineMap =>
  LineMap.of({
    ...LINE,
    defaultAgent: names === 'nobody' ? null : names,
    defaultAssignee: assigns === 'nobody' ? null : `${assigns}@acme.com`,
  });

const PROPOSED = ProposalOrigin.inChat({
  chatId: ChatId.of('chat_1'),
  position: MessagePosition.of(1),
});

const ORIGINS: Readonly<
  Record<History['owner'], Partial<Parameters<typeof Task.add>[0]>>
> = {
  'maya opens it': { createdBy: PEOPLE.maya },
  'juno starts it': { startedByAgent: AgentStart.onItsOwn(SPEAKING.juno) },
  'milo starts it': { startedByAgent: AgentStart.onItsOwn(SPEAKING.milo) },
  'maya opens it and gives it to milo': { createdBy: PEOPLE.maya },
  'maya opens it and gives it to juno': { createdBy: PEOPLE.maya },
  'maintenance files it': { filedByMaintenance: true },
  'something outside opens it': { receivedFrom: Happening.of('sentry.issue') },
  'something outside opens it, and maya gives it to juno': {
    receivedFrom: Happening.of('sentry.issue'),
  },
  'maya accepts a proposal of a person’s chat': {
    createdBy: PEOPLE.maya,
    proposedIn: PROPOSED,
    ledFromOutside: false,
  },
  'maya accepts a proposal that text from outside led to': {
    createdBy: PEOPLE.maya,
    proposedIn: PROPOSED,
    ledFromOutside: true,
  },
  'maya accepts a proposal, and nothing tells what led to it': {
    createdBy: PEOPLE.maya,
    proposedIn: PROPOSED,
  },
};

const added = (line: LineMap, owner: History['owner']): Task =>
  Task.add({
    line,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    ...ORIGINS[owner],
    now: START,
    newId: () => 'task_1',
  });

const said = (line: LineMap, words: string) => ({
  line,
  body: TaskNoteBody.of(words),
  at: START,
  voice: Voice.station(),
});

const RUN = RunId.of('run_1');

const FOLLOWED = 'who looks after it, who wakes up, and who has the question';
const STORED = 'what is stored of it can be loaded again';

oracleProperty({
  id: 'work-line-agents',
  law: {
    statement:
      'The default agent of a line looks after each new task of the line that no other agent looks after, and has what it asks first, also when it fails. Where text from outside opened the task or led to it, or where nothing tells what led to it, it may only read, propose and answer, until a person gives it the task. On every other task it has all its tools. An agent that started a task, or got it from a person, keeps it. The default agent does not wake up when a task opens or is completed; only an agent whose own the task is hears that it is completed. People have the question at once when the agent is paused, at its ceiling or gone, or when the team does not have the agent that the line names. A task that is open keeps whom it has when the line names another agent, or none, or its first one. With no default agent nobody wakes up for a task that no agent has. On a line with a default agent, a task that no person has goes to the default assignee when it opens, if that person is on the team.',
    authority:
      "The owner's plan for one voice in a line: the default agent looks after every task that no other agent looks after, keeps all its tools while it answers unless the text of a stranger led to the task, wakes up only when it is needed, and tasks that are open when a line gets its agent stay as they are.",
    limits:
      'One task on one line, up to its first question or its end. Which agent may answer, and for how long, is in work-agents-answers. What one that only answers may do in its run is in work-only-answers. How a proposal and a chat tell what led to a task is in create-task-from-proposal.handler.spec.ts, and what is stored of it in line-agents.e2e-spec.ts.',
  },
  owns: [
    'src/contexts/work/application/services/line-agents.service.ts#LineAgents.lookAfter',
    'src/contexts/work/application/services/create-task.ts#CreateTask.create',
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.onEnded',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.followedForLine',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.ownAgent',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.isLedFromOutside',
  ],
  histories: HISTORIES,
  label: ({ names, later, owner, standing, happens, assigns }) =>
    `the line names ${names}, and ${later} later; juno is ${standing}; ${owner}; the line gives its tasks to ${assigns}; ${happens}`,
  model: owedOf,
  driver: noting(async (history, observe) => {
    const { names, later, owner, standing, happens, assigns } = history;
    let stored: Task | null = null;
    const wakes: string[] = [];
    const inTransaction = <T,>(work: () => Promise<T>): Promise<T> => work();
    const dispatch = partial<TaskDispatching>({
      runIdFor: async () => RUN,
    });
    const tasks = partial<TaskRepository>({
      add: async (task) => {
        stored = task;
      },
      find: async () => stored,
      save: async (task) => {
        stored = task;
      },
    });
    const opening = naming(names, assigns);
    const created = await new CreateTask(
      tasks,
      dispatch,
      { inTransaction },
      new FilesLoader(
        partial<AttachmentStorePort>({ taken: async () => undefined }),
      ),
      { noteTask: async () => undefined },
      lineAgentsOf(agentsOf(agentsIn(standing, false)), {
        'leon@acme.com': PEOPLE.leon,
      }),
    ).create({ task: added(opening, owner), line: opening });
    const line = naming(later, assigns);
    const questions = new TaskQuestions(
      tasks,
      partial<ChatRepository>({ find: async () => null }),
      partial<LineMapsPort>({ findByStation: async () => line }),
      agentsOf(agentsIn(standing, true)),
      partial<WakeUpsPort>({
        request: async ({ agentId }) => {
          const refused = refusalOf(agentId, standing);

          wakes.push(NAMED[agentId.value] ?? agentId.value);

          return refused ? { refused } : 'waiting';
        },
        questionClosed: async () => {},
        closingOf: async () => 'open',
      }),
      dispatch,
      { inTransaction },
      { now: () => START, sleep: async () => {} },
      partial<PersonReaderPort>({ find: async () => null }),
      { markReply: async () => undefined },
      { mayFollow: async () => false },
    );
    const given = owner.includes('gives it to')
      ? created.handedTo(
          SPEAKING[owner.endsWith('juno') ? 'juno' : 'milo'],
          START,
        )
      : created;

    given.pullEvents();
    stored = given;

    if (happens === 'it is completed') {
      await questions.onEnded(
        partial<TaskEndingReported>({
          taskId: given.id,
          ending: partial<TaskEnding>({ state: 'completed' }),
          at: START,
        }),
      );
    } else {
      const asking =
        happens === 'the run asks'
          ? given.putToAPerson(RUN, said(line, 'Which table?'))
          : given.failed(
              TaskFailure.fromRun('exited'),
              said(line, 'It failed.'),
              RUN,
              line,
            );

      stored = asking;

      for (const event of asking.pullEvents()) {
        if (event instanceof TaskAskedAgent) {
          await questions.onAsked(event);
        }
      }
    }

    const end: Task = stored;

    observe('owed', {
      follower: end.follower
        ? (NAMED[end.follower.id.value] ?? end.follower.id.value)
        : null,
      wakes,
      has: end.firstResponder
        ? (NAMED[end.firstResponder.agent.id.value] ?? 'another')
        : null,
      onlyAnswers: end.followerOnlyAnswers,
      assignee:
        Object.entries(PEOPLE).find(([, person]) =>
          end.assignee?.equals(person),
        )?.[0] ?? null,
    });
    observe('loads', loadable(end));
  }),
  check: (_history, observations, owed): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('owed', FOLLOWED, seen(observations, 'owed'), owed) ??
    differs('loads', STORED, seen(observations, 'loads'), true) ??
    pass,
  calibrations: [
    {
      name: 'a line without an agent wakes one',
      law: FOLLOWED,
      history: { enumerated: 0 },
      corrupt: saying('owed', {
        follower: 'juno',
        wakes: ['juno'],
        has: 'juno',
        onlyAnswers: true,
        assignee: null,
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
