// Who gets the open tasks of an agent that is deleted. Milo is deleted here, and juno stays.
//
//   the line names juno; milo started the task; it works                 // → juno looks after it, with all its tools
//   the same, but text from outside led to the task                      // → juno may only read, propose and answer there
//   the same, but nobody recorded what led to the task                   // → the same: it can have been such text
//   the line names nobody; milo started the task; it works               // → people have it
//   the line names milo; he looks after the task for the line            // → people have it
//   the line names juno; milo has the open question of his task          // → people have that question, juno has the next one
//   juno started the task; the line names nobody                         // → nothing changes
import type { TeamAgent } from '@agents/application/ports/agents.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { PassOnTasksOfDeletedAgent } from '@work/application/events/handlers/pass-on-tasks-of-deleted-agent.handler';
import type { FollowedTask } from '@work/application/ports/followed-tasks-reader.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { lineAgentsOf } from '@work/application/services/line-agents.fake-spec';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import {
  LINE,
  loadable,
  START,
  stationAt,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

const NAMES = ['nobody', 'juno', 'milo'] as const;

const HAS = [
  'nobody',
  'milo started it',
  'milo proposed it',
  'maya gave it to milo',
  'milo for the line',
  'juno started it',
  'juno for the line',
] as const;

const LED_BY = [
  'a person',
  'text from outside',
  'something that nobody recorded',
] as const;

const STANDS = ['works', 'asks its agent', 'asks people'] as const;

interface History {
  readonly names: (typeof NAMES)[number];
  readonly has: (typeof HAS)[number];
  readonly ledBy: (typeof LED_BY)[number];
  readonly stands: (typeof STANDS)[number];
}

const HISTORIES: readonly History[] = NAMES.flatMap((names) =>
  HAS.flatMap((has) =>
    LED_BY.flatMap((ledBy) =>
      STANDS.map((stands): History => ({ names, has, ledBy, stands })),
    ),
  ),
).filter(({ has, stands }) => has !== 'nobody' || stands !== 'asks its agent');

interface Owed {
  readonly follower: string | null;
  readonly onlyAnswers: boolean;
  // Who has the question that was open. Null when people have it, and when there was none.
  readonly keeps: string | null;
  // The question that people got because the agent is gone.
  readonly leftToPeople: number;
  // Who has the question that the run asks after that. Not asked while another one is open.
  readonly next: string | null;
}

const owedOf = ({ names, has, ledBy, stands }: History): Owed => {
  const wasMilos = has.includes('milo');
  const follower = has.startsWith('juno')
    ? 'juno'
    : wasMilos && names === 'juno'
      ? 'juno'
      : null;

  return {
    follower,
    onlyAnswers:
      follower !== null &&
      ledBy !== 'a person' &&
      (wasMilos || has === 'juno for the line'),
    keeps: stands === 'asks its agent' && !wasMilos ? 'juno' : null,
    leftToPeople: stands === 'asks its agent' && wasMilos ? 1 : 0,
    next: stands === 'works' ? follower : null,
  };
};

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });

const nameOf = (agent: AgentId | undefined): string | null =>
  agent ? (agent.equals(JUNO.id) ? 'juno' : 'milo') : null;

const RUN = RunId.of('run_1');

const ofJuno = partial<TeamAgent>({
  id: JUNO.id,
  key: 'juno',
  name: 'Juno',
  teamId: TEAM_ID,
});

const opened = ({ has, ledBy }: Pick<History, 'has' | 'ledBy'>): Task => {
  const agent = has.includes('milo') ? MILO : JUNO;
  const added = Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    startedByAgent: has.endsWith('started it')
      ? AgentStart.onItsOwn(agent)
      : null,
    proposedBy: has.endsWith('proposed it') ? agent : null,
    ledFromOutside: ledBy === 'text from outside',
    now: START,
    newId: () => 'task_1',
  });
  // As it is stored when it opened before anybody recorded that.
  const task = (
    ledBy === 'something that nobody recorded'
      ? Task.rehydrate({ ...added, isLedFromOutside: null })
      : added
  ).assignRun(RUN, LINE);

  if (has.startsWith('maya gave')) {
    return task.handedTo(agent, START);
  }

  return has.endsWith('for the line') ? task.followedForLine(agent) : task;
};

const asked = (task: Task): Task =>
  task.putToAPerson(RUN, {
    line: LINE,
    body: TaskNoteBody.of('Which table?'),
    at: START,
    voice: Voice.station(),
  });

const standing = (task: Task, stands: History['stands']): Task => {
  if (stands === 'works') {
    return task;
  }

  return stands === 'asks people'
    ? asked(task).leftToPeople(null, START, 'passed-on')
    : asked(task);
};

const PASSED = 'who looks after the task, and who has its questions';
const STORED = 'what is stored of it can be loaded again';

oracleProperty({
  id: 'work-deleted-agent-tasks',
  law: {
    statement:
      'When an agent is deleted, each open task that it looks after goes to the default agent of the line, or to people when the line names no other agent. The new agent has all its tools there. Where text from outside led to the task, it may only read, propose and answer, whoever had the task before. A question that the deleted agent had goes to people at once, and to no second agent. The new agent has the next question first. The tasks of other agents, and those that no agent has, stay as they are.',
    authority:
      "The owner's plan for one voice in a line: if an agent is deleted, its open tasks go to the line's default agent, or else to people. An agent keeps all its tools while it answers, except on a task that the text of a stranger led to.",
    limits:
      'One open task. What led to a task is in work-line-agents. Which tasks an agent has, and that finished ones stay, is in line-agents.e2e-spec.ts.',
  },
  owns: [
    'src/contexts/work/application/events/handlers/pass-on-tasks-of-deleted-agent.handler.ts#PassOnTasksOfDeletedAgent.passOn',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.leftByDeletedAgent',
  ],
  histories: HISTORIES,
  label: ({ names, has, ledBy, stands }) =>
    `the line names ${names}; the task: ${has}; ${ledBy} led to it; it ${stands}`,
  model: owedOf,
  driver: noting(async ({ names, has, ledBy, stands }, observe) => {
    let stored = standing(opened({ has, ledBy }), stands);
    const line = LineMap.of({
      ...LINE,
      defaultAgent: names === 'nobody' ? null : names,
    });

    stored.pullEvents();

    await new PassOnTasksOfDeletedAgent(
      { openOf: async () => [partial<FollowedTask>({ id: stored.id })] },
      {
        find: async () => stored,
        save: async (task) => {
          stored = task;
        },
      },
      partial<LineMapsPort>({ findByStation: async () => line }),
      lineAgentsOf(agentsOf([ofJuno])),
      { inTransaction: (work) => work() },
      { now: () => START, sleep: async () => {} },
    ).passOn(MILO.id);

    const left = stored
      .pullEvents()
      .filter((event) => event instanceof TaskAskLeftToPeople);

    observe('owed', {
      follower: nameOf(stored.follower?.id),
      onlyAnswers: stored.followerOnlyAnswers,
      keeps: nameOf(stored.firstResponder?.agent.id),
      leftToPeople: left.length,
      next:
        stands === 'works'
          ? nameOf(asked(stored).firstResponder?.agent.id)
          : null,
    });
    observe('loads', loadable(stored));
  }),
  check: (_history, observations, owed): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('owed', PASSED, seen(observations, 'owed'), owed) ??
    differs('loads', STORED, seen(observations, 'loads'), true) ??
    pass,
  calibrations: [
    {
      name: 'the deleted agent keeps it',
      law: PASSED,
      history: { enumerated: 0 },
      corrupt: saying('owed', {
        follower: 'milo',
        onlyAnswers: false,
        keeps: null,
        leftToPeople: 0,
        next: 'milo',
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
