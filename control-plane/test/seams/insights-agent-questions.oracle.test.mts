import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordAskingRun } from '@insights/application/services/record-asking-run.service';
import { RecordTaskAction } from '@insights/application/services/record-task-action.service';
import type { TaskActions } from '@insights/domain/aggregates/task-actions.aggregate';
import { TaskActionsInMemory } from '@insights/insights.fake-spec';
// Whose question it was. The line asks a question, an agent of the team can have it before people, and Insights hears of
// each step from its own event, in any order and more than once.
//
//   its agent has it first, and answers       // → never a question to people
//   its agent has it first, leaves it at 15   // → a question to people, from 15 on
import {
  type InsightsHandlers,
  insightsSubscribers,
} from '@insights/presentation/events/insights.subscribers';
import {
  inTransaction,
  RunRecordsInMemory,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  heardOf,
  MINUTE,
  outcomeOf,
  QUESTION_LIVES,
  type QuestionLife,
  REASONS,
  type Reasons,
  type SaidReason,
  SOME_REASONS,
} from '../support/question-lives';
import { noting, orders, saying, seen } from './histories';

const ON = {
  taskId: 'task_1',
  workspaceId: WORKSPACE.value,
  stationId: 'station_1',
};
const TASK = TaskId.of(ON.taskId);

// A task asks its next question long after what became of the one before.
const askedAt = (place: number): Date =>
  new Date(Date.UTC(2026, 11, 28, 9 + 2 * place));

const runOf = (place: number): string => `run_${place}`;

const eventsOf = (
  lives: readonly QuestionLife[],
  reasons = SOME_REASONS,
): readonly DomainEvent[] =>
  lives.flatMap((life, place) =>
    heardOf(
      { life, askedAt: askedAt(place), runId: runOf(place), reasons },
      ON,
    ),
  );

interface History {
  readonly lives: readonly QuestionLife[];
  // Places of its events, as they are delivered.
  readonly delivered: readonly number[];
  readonly reasons?: Reasons;
}

const placesOf = (lives: readonly QuestionLife[]): readonly number[] =>
  eventsOf(lives).map((_event, place) => place);

const ONE: readonly History[] = QUESTION_LIVES.flatMap((life) =>
  orders(placesOf([life])).flatMap((order) =>
    order.length === life.length
      ? [
          { lives: [life], delivered: order },
          { lives: [life], delivered: [...order, ...order] },
          ...order.map((again) => ({
            lives: [life],
            delivered: [...order, again],
          })),
        ]
      : [],
  ),
);

const TWO: readonly History[] = QUESTION_LIVES.flatMap((first) =>
  QUESTION_LIVES.flatMap((second) => {
    const lives = [first, second];
    const places = placesOf(lives);

    return [
      places,
      [...places].reverse(),
      ...places.map((_place, by) => [
        ...places.slice(by),
        ...places.slice(0, by),
      ]),
      // Each question on its own, in turns.
      [
        ...places.filter((place) => place % 2 === 0),
        ...places.filter((place) => place % 2 === 1),
        ...places,
      ],
    ].map((delivered) => ({ lives, delivered }));
  }),
);

// Whatever is said the first time, and whatever the second time.
const SAID: readonly SaidReason[] = [
  ...REASONS,
  'a reason of a newer server',
  null,
];

const EACH_REASON: readonly History[] = QUESTION_LIVES.flatMap((life) => {
  if (!life.includes('the agent leaves it to people')) {
    return [];
  }

  const agains = life.includes('the agent leaves it to people again')
    ? SAID
    : [null];
  const places = placesOf([life]);

  return SAID.flatMap((first) =>
    agains.flatMap((again) =>
      [places, [...places].reverse(), [...places, ...places]].map(
        (delivered): History => ({
          lives: [life],
          delivered,
          reasons: {
            ...SOME_REASONS,
            'the agent leaves it to people': first,
            'the agent leaves it to people again': again,
          },
        }),
      ),
    ),
  );
});

// People seem to get a question that an agent answered, while only what came after the answer has arrived. The run counts as one
// that asked a person then, and that is never taken back.
const toldBeforeItsAnswer = (
  lives: readonly QuestionLife[],
  place: number,
  delivered: readonly number[],
): boolean => {
  const life = lives[place] ?? [];
  const before = lives.slice(0, place).flat().length;
  const arrived = (step: number): number => delivered.indexOf(before + step);
  const answer = life.indexOf('an agent answers');
  const after = life.findIndex(
    (step) =>
      step === 'the next agent leaves it to people after an answer' ||
      step === 'a person ends it after the answer of an agent',
  );

  return after >= 0 && Math.max(arrived(0), arrived(after)) < arrived(answer);
};

class AnnouncingTaskActions extends TaskActionsInMemory {
  readonly raised: DomainEvent[] = [];

  override async add(taskActions: TaskActions): Promise<void> {
    this.raised.push(...taskActions.pullEvents());
    await super.add(taskActions);
  }

  override async save(taskActions: TaskActions): Promise<void> {
    this.raised.push(...taskActions.pullEvents());
    await super.save(taskActions);
  }
}

oracleProperty({
  id: 'insights-agent-questions',
  law: {
    statement:
      'A question counts for people from the moment they got it: when it was asked if no agent had it first, when its agent left it to them, or when a person ended it while the agent had it, which includes that they resolved it or moved the task on. Later events never change that. A question that an agent answered before that never counts for people. Neither does one that the agent still has, or that the line ended while the agent had it. A run counts as one that asked a person once people got its question, and not before. When an agent answered and when a person corrected that answer is kept as well. So is why its agent left a question to people: the reason of the first time, also when another agent had it later and left it for another one. Where an event names no reason, or one that this server does not know, it is not known, and never that the agent passed it on. All of this is the same whatever order the events arrive in, and however often. An event that says nothing of agents means that people had the question at once.',
    authority:
      "The owner's rule of 2026-12-29: a question that an agent answered must no longer count as a person's work. The owner's plan for reliable agents, part 9: one outcome for each question, and no reason is not known. task.first-responder.spec.ts: 'asks the agent that started it before it asks people', 'waits for people once its agent passes the question on, with what it found', 'lets a person answer first', and 'says that a person took it: a person resolves it'.",
    limits:
      'Not how the numbers of the pages are read from it, which agent-questions-insights.e2e-spec.ts checks. Not which reason holds, which work-questions-left checks. Not who ended a question, which Work says: a question that a rule of the line, a run or somebody without an account ended while its agent had it counts for nobody, and neither side has it when a newer question follows. A question that an agent answered stays the agent’s, also when a person resolves its conversation and opens it again. If people then get it, and that news arrives before the answer, the run counts as one that asked a person and stays so. Not a question of a turn that a person drives, nor two questions asked at the same moment. It does not deliver a task that is deleted, which insights-task-records does.',
  },
  owns: [
    'src/contexts/insights/domain/value-objects/question-handling.vo.ts#QuestionHandling.with',
    'src/contexts/insights/domain/value-objects/question-handling.vo.ts#QuestionHandling.peoples',
    'src/contexts/insights/domain/value-objects/question-handling.vo.ts#QuestionHandling.leftToPeopleAt',
    'src/contexts/insights/domain/aggregates/task-actions.aggregate.ts#TaskActions.handled',
    'src/contexts/insights/application/services/record-task-action.service.ts#RecordTaskAction.asked',
    'src/contexts/insights/application/services/record-asking-run.service.ts#RecordAskingRun.asked',
  ],
  histories: [...ONE, ...TWO, ...EACH_REASON],
  label: ({ lives, delivered, reasons }) =>
    `${lives.map((life) => life.join(', ')).join('; then ')} (delivered ${delivered.join(' ')}${reasons ? `, left as ${Object.values(reasons).join(', ')}` : ''})`,
  resolve: ({ lives, delivered, reasons }) => {
    const events = eventsOf(lives, reasons);

    return {
      lives,
      delivered,
      reasons,
      heard: delivered.flatMap((place) => events.slice(place, place + 1)),
    };
  },
  model: ({ lives, delivered, reasons }) =>
    lives.map((life, place) => {
      const outcome = outcomeOf(life, reasons);

      return {
        reached: outcome.reached,
        taken: outcome.taken,
        left: outcome.left ? outcome.reached : null,
        leftBecause: outcome.left ? outcome.because : null,
        answeredBeforePeople: outcome.answeredByAgentAlone ? 40 : null,
        answeredByAgent: life.includes('an agent answers') ? 40 : null,
        corrected: outcome.corrected ? 50 : null,
        runAskedAPerson:
          outcome.reached !== null ||
          toldBeforeItsAnswer(lives, place, delivered),
      };
    }),
  driver: noting(async ({ lives, heard }, observe) => {
    const taskActions = new AnnouncingTaskActions();
    const records = new RunRecordsInMemory();
    const recorder = new FactRecorder(deletionsInMemory());
    const subscribers = insightsSubscribers(
      partial<InsightsHandlers>({
        recordingTaskActions: new RecordTaskAction(
          taskActions,
          recorder,
          inTransaction,
        ),
        asking: new RecordAskingRun(records, recorder, inTransaction),
        acting: partial<InsightsHandlers['acting']>({
          acted: async () => undefined,
        }),
      }),
    );
    const deliver = async (event: DomainEvent): Promise<void> => {
      for (const each of subscribers) {
        if (each.kinds.includes(event.kind)) {
          await each.handle(event, anOutboxRecord());
        }
      }

      for (const raised of taskActions.raised.splice(0)) {
        await deliver(raised);
      }
    };

    for (const event of heard) {
      await deliver(event);
    }

    const kept = await taskActions.of(TASK);
    const observed: unknown[] = [];

    for (let place = 0; place < lives.length; place++) {
      const asked = askedAt(place);
      const handling = kept?.questionHandlings.find((each) => each.isOf(asked));
      const people = handling
        ? handling.peoples
        : { from: asked, taken: false };
      const after = (at: Date | null | undefined): number | null =>
        at ? (+at - +asked) / MINUTE : null;

      observed.push({
        reached: after(people?.from),
        taken: people?.taken ?? false,
        left: after(handling?.leftToPeopleAt),
        leftBecause: handling?.leftToPeopleAt ? handling.leftBecause : null,
        answeredBeforePeople: after(handling?.answeredBeforePeopleAt),
        answeredByAgent: after(handling?.answeredAt),
        corrected: after(handling?.correctedAt),
        runAskedAPerson:
          (await records.of(RunId.of(runOf(place))))?.asked ?? false,
      });
    }

    observe('counts for', observed);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'counts for',
      'each question counts for the side that had it',
      seen(observations, 'counts for'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nobody had it',
      law: 'each question counts for the side that had it',
      history: { enumerated: 1 },
      corrupt: saying('counts for', []),
    },
  ],
});
