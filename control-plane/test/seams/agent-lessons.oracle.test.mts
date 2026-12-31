// What a person writes on a task can teach the agent that had its question.
//
//   it asks; juno passes it on; maya answers      // → maya's answer teaches juno
//   it asks; juno answers; maya corrects it       // → so does the correction
//   it asks; maya only quotes somebody            // → nothing, as these are not maya's words
//   it asks; somebody answers in another tool     // → nothing
//   text from outside led to the task             // → nothing, whoever answers
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import {
  actingAs,
  LINE,
  openFrom,
  PEOPLE,
  RANK,
  START,
  stationAt,
  TEAM,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { type NewNote, Task } from '@work/domain/aggregates/task.aggregate';
import { Lessons } from '@work/domain/services/lessons';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen, sequences } from './histories';

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });

const STEPS = [
  'it asks',
  'juno answers',
  'juno passes it on',
  'time runs out',
  'maya answers',
  'maya answers with a quote and own words',
  'maya only quotes',
  'maya corrects the answer',
  'somebody answers in another tool',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  // Whose task it is. Nobody's is a task that a person made. Text from outside led juno to propose the third.
  readonly of: 'juno' | 'nobody' | 'juno from outside';
  readonly steps: readonly Step[];
}

// ---- What should hold ----

interface Said {
  readonly notes: number;
  readonly asks: boolean;
  // The open question is with juno, so nobody else has to answer yet.
  readonly withJuno: boolean;
  readonly junoAnswered: boolean;
  readonly teaching: readonly number[];
}

const BEGUN: Said = {
  notes: 0,
  asks: false,
  withJuno: false,
  junoAnswered: false,
  teaching: [],
};

const TEACHES: ReadonlySet<Step> = new Set([
  'maya answers',
  'maya answers with a quote and own words',
]);

// A step that cannot happen then changes nothing.
const after =
  (junos: boolean, teaches: boolean) =>
  (said: Said, step: Step): Said => {
    const wrote = { ...said, notes: said.notes + 1 };

    switch (step) {
      case 'it asks':
        return said.asks ? said : { ...wrote, asks: true, withJuno: junos };
      case 'juno answers':
        return said.withJuno
          ? { ...wrote, asks: false, withJuno: false, junoAnswered: true }
          : said;
      case 'juno passes it on':
        return junos ? { ...wrote, withJuno: false } : said;
      case 'time runs out':
        return { ...said, withJuno: false };
      case 'maya answers':
      case 'maya answers with a quote and own words':
      case 'maya only quotes':
      case 'somebody answers in another tool':
        return said.asks
          ? {
              ...wrote,
              asks: false,
              withJuno: false,
              teaching:
                teaches && TEACHES.has(step)
                  ? [...said.teaching, said.notes]
                  : said.teaching,
            }
          : said;
      case 'maya corrects the answer':
        return said.junoAnswered
          ? {
              ...wrote,
              asks: false,
              withJuno: false,
              teaching: teaches
                ? [...said.teaching, said.notes]
                : said.teaching,
            }
          : said;
    }
  };

const owed = ({ of, steps }: History): Said =>
  steps.reduce(after(of !== 'nobody', of === 'juno'), BEGUN);

// ---- What the code does ----

const written = (words: string, voice: Voice): NewNote => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const MAYA = Voice.person(PEOPLE.maya);

const answeredWith =
  (words: string) =>
  (task: Task): Task =>
    task.answerAs(actingAs(PEOPLE.maya), openFrom(task), written(words, MAYA));

const DO: Readonly<Record<Step, (task: Task) => Task>> = {
  'it asks': (task) =>
    task.askedAbout(written('Which table?', Voice.station()), null),
  'juno answers': (task) =>
    task.answeredByAgent(written('The users table.', Voice.agent(JUNO))),
  'juno passes it on': (task) =>
    task.passedToPeople(written('I do not know.', Voice.agent(JUNO))),
  'time runs out': (task) => task.leftToPeople(null, START, 'too-late'),
  'maya answers': answeredWith('The accounts table.'),
  'maya answers with a quote and own words': answeredWith(
    '> The users table.\n\nNo, the accounts table.',
  ),
  'maya only quotes': answeredWith('> The accounts table.\n\n > Always.'),
  'maya corrects the answer': (task) =>
    task.corrected(
      written('No, the accounts table.', MAYA),
      actingAs(PEOPLE.maya),
      TEAM,
    ),
  'somebody answers in another tool': (task) =>
    present(
      task.reactTo(
        {
          kind: 'answers',
          to: openFrom(task),
          line: LINE,
          body: TaskNoteBody.of('The accounts table.'),
          anchor: null,
          aside: null,
        },
        {
          at: START,
          voice: Voice.world(PEOPLE.maya),
          fromOutside: false,
          attachments: [],
          ranksAtDestination: [],
          members: TEAM,
          actors: everybodyActs,
        },
      ),
    ),
};

const possible = (task: Task, step: Step, of: History['of']): boolean => {
  switch (step) {
    case 'it asks':
      return !task.awaitingReview;
    case 'juno answers':
      return task.awaitingReview && task.firstResponder !== null;
    case 'juno passes it on':
      return of !== 'nobody';
    case 'time runs out':
      return true;
    case 'maya corrects the answer':
      return task.agentAnswer !== null;
    case 'maya answers':
    case 'maya answers with a quote and own words':
    case 'maya only quotes':
    case 'somebody answers in another tool':
      return task.awaitingReview;
  }
};

const taughtTo = (task: Task, agent: SpeakingAgent): readonly number[] =>
  task.notes
    .filter(({ position }) =>
      Lessons.teaches(task, position, AgentId.of(agent.id.value)),
    )
    .map(({ position }) => position.value);

const lived = ({ of, steps }: History): Task =>
  steps.reduce(
    (task, step) => (possible(task, step, of) ? DO[step](task) : task),
    Task.add({
      line: LINE,
      at: present(stationAt('implementation')).id,
      title: TaskTitle.of('Fix the login'),
      rank: RANK,
      createdBy: of === 'nobody' ? PEOPLE.maya : null,
      startedByAgent: of === 'juno' ? AgentStart.onItsOwn(JUNO) : null,
      proposedBy:
        of === 'juno from outside' ? { agent: JUNO, fromOutside: true } : null,
      now: START,
      newId: () => 'task_1',
    }),
  );

const TAUGHT = 'an agent learns from the answers to its questions';
const NOBODY_ELSE = 'no other agent learns from them';

oracleProperty({
  id: 'agent-lessons',
  law: {
    statement:
      'What a person of the team writes teaches an agent only when they answer a question that the agent had, or correct its answer, in words of their own. Nothing on a task that text from outside led to teaches.',
    authority:
      "The plan for agents of a line: 'It learns only from what team members write, never from quoted text.' Lessons.teaches: 'Words from another tool, quoted words and a decision on an approval teach nothing.' The rule that goes with spotlight#1894: 'a task with followerOnlyAnswers teaches nothing.'",
    limits:
      'A person can hand over a task that text from outside led to, which is not here. Only lines that start with > count as quoted. One task with one agent, whose questions are all put into words. Which run may propose something from it, and what the team already remembers, is not here.',
  },
  owns: [
    'src/contexts/work/domain/services/lessons.ts#Lessons.teaches',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.corrected',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.passedToPeople',
  ],
  histories: (['juno', 'nobody', 'juno from outside'] as const).flatMap((of) =>
    sequences(STEPS, 4).map((steps): History => ({ of, steps })),
  ),
  label: ({ of, steps }) =>
    `a task of ${of}; ${steps.join(', ') || 'nothing happens'}`,
  resolve: (history: History) => history,
  model: owed,
  driver: noting((history: History, observe) => {
    const task = lived(history);

    observe('notes', task.notes.length);
    observe('teaching', taughtTo(task, JUNO));
    observe('teaching milo', taughtTo(task, MILO));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'notes',
      'each step happens or not',
      seen(observations, 'notes'),
      expected.notes,
    ) ??
    differs(
      'teaching',
      TAUGHT,
      seen(observations, 'teaching'),
      expected.teaching,
    ) ??
    differs(
      'teaching milo',
      NOBODY_ELSE,
      seen(observations, 'teaching milo'),
      [],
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
      name: 'a note is missing',
      law: 'each step happens or not',
      history: { enumerated: 0 },
      corrupt: saying('notes', 9),
    },
    {
      name: 'every note teaches',
      law: TAUGHT,
      history: { enumerated: 0 },
      corrupt: saying('teaching', [0, 1, 2]),
    },
    {
      name: 'another agent learns',
      law: NOBODY_ELSE,
      history: { enumerated: 0 },
      corrupt: saying('teaching milo', [1]),
    },
  ],
});
