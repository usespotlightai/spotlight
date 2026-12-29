// What can become of a question that a run of the line asks, told as the events that Insights hears, and what the rule
// says about it. The rule is walked here step by step, in the order in which things happened.
import { TASK_ACTED_ON } from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import { TASK_AGENT_ANSWER_CORRECTED } from '@shared-kernel/application/integration-events/task-agent-answer-corrected.integration-event';
import { TASK_ANSWERED_BY_AGENT } from '@shared-kernel/application/integration-events/task-answered-by-agent.integration-event';
import { TASK_ASK_LEFT_TO_PEOPLE } from '@shared-kernel/application/integration-events/task-ask-left-to-people.integration-event';
import { TASK_ASKED } from '@shared-kernel/application/integration-events/task-asked.integration-event';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

type Step =
  | 'asks people'
  | 'asks its agent'
  | 'the agent leaves it to people'
  | 'a person takes it from the agent'
  | 'a person answers'
  | 'an agent answers'
  | 'a person corrects the agent'
  | 'a person sends the work back';

export type QuestionLife = readonly Step[];

const PEOPLE = 'asks people';
const AGENT = 'asks its agent';
const LEAVES = 'the agent leaves it to people';
const TAKES = 'a person takes it from the agent';
const PERSON = 'a person answers';
const ANSWERS = 'an agent answers';
const CORRECTS = 'a person corrects the agent';
// Long after an agent answered, and no answer to the question.
const SENDS_BACK = 'a person sends the work back';

const ONCE_WITH_PEOPLE: readonly QuestionLife[] = [
  [],
  [PERSON],
  [ANSWERS],
  [ANSWERS, CORRECTS],
  [ANSWERS, SENDS_BACK],
];

export const QUESTION_LIVES: readonly QuestionLife[] = [
  ...ONCE_WITH_PEOPLE.map((then) => [PEOPLE, ...then] as const),
  // A person hands a question that people already have to an agent.
  ...ONCE_WITH_PEOPLE.map((then) => [PEOPLE, LEAVES, ...then] as const),
  [PEOPLE, TAKES],
  [AGENT],
  [AGENT, TAKES],
  [AGENT, ANSWERS],
  [AGENT, ANSWERS, CORRECTS],
  [AGENT, ANSWERS, SENDS_BACK],
  ...ONCE_WITH_PEOPLE.map((then) => [AGENT, LEAVES, ...then] as const),
];

export const MINUTE = 60_000;

const NEVER_BEFORE: Readonly<Record<Step, number>> = {
  [PEOPLE]: 0,
  [AGENT]: 0,
  [TAKES]: 4,
  [LEAVES]: 15,
  [PERSON]: 30,
  [ANSWERS]: 40,
  [CORRECTS]: 50,
  [SENDS_BACK]: 60,
};

// In minutes after it was asked.
const minuteOf = (step: Step): number => NEVER_BEFORE[step];

export interface AskedQuestion {
  readonly life: QuestionLife;
  readonly askedAt: Date;
  readonly runId: string;
}

export interface OnTask {
  readonly taskId: string;
  readonly workspaceId: string;
  readonly stationId: string;
}

export const heardOf = (
  { life, askedAt, runId }: AskedQuestion,
  { taskId, workspaceId, stationId }: OnTask,
): readonly DomainEvent[] => {
  const on = { taskId, workspaceId };
  const asked = askedAt.toISOString();

  return life.map((step): DomainEvent => {
    const at = new Date(+askedAt + minuteOf(step) * MINUTE).toISOString();
    const acted = {
      kind: TASK_ACTED_ON,
      ...on,
      stationId,
      action: 'answered',
      by: 'user_ada',
      afterRunId: runId,
      at,
      tool: null,
      server: null,
    };

    switch (step) {
      case PEOPLE:
      case AGENT:
        return {
          kind: TASK_ASKED,
          ...on,
          stationId,
          at,
          runId,
          driver: 'line',
          runAsked: true,
          // An older server says nothing of agents.
          ...(step === AGENT ? { agentFirst: true } : {}),
        } as DomainEvent;
      case TAKES:
        return { ...acted, tookQuestionOf: asked } as DomainEvent;
      case PERSON:
        return acted;
      case SENDS_BACK:
        return { ...acted, action: 'sent-back' } as DomainEvent;
      case LEAVES:
        return {
          kind: TASK_ASK_LEFT_TO_PEOPLE,
          ...on,
          at,
          askedAt: asked,
        } as DomainEvent;
      case ANSWERS:
        return {
          kind: TASK_ANSWERED_BY_AGENT,
          ...on,
          askedAt: asked,
          at,
        } as DomainEvent;
      case CORRECTS:
        return {
          kind: TASK_AGENT_ANSWER_CORRECTED,
          ...on,
          askedAt: asked,
          at,
        } as DomainEvent;
    }
  });
};

export interface QuestionOutcome {
  // In minutes after it was asked. Null when people never got it.
  readonly reached: number | null;
  // Nobody waited for the person who took it.
  readonly taken: boolean;
  // Null while people have it and nobody answered.
  readonly ended: number | null;
  // How long people let it wait for a person who answered.
  readonly personAnsweredAfter: number | null;
  readonly answeredByAgentAlone: boolean;
  readonly passedOn: boolean;
  readonly corrected: boolean;
}

export const outcomeOf = (life: QuestionLife): QuestionOutcome => {
  let outcome: QuestionOutcome = {
    reached: null,
    taken: false,
    ended: null,
    personAnsweredAfter: null,
    answeredByAgentAlone: false,
    passedOn: false,
    corrected: false,
  };

  for (const step of life) {
    const now = minuteOf(step);
    const { reached } = outcome;

    if (step === PEOPLE) {
      outcome = { ...outcome, reached: now };
    } else if (step === LEAVES && reached === null) {
      outcome = { ...outcome, reached: now, passedOn: true };
    } else if (step === TAKES && reached === null) {
      outcome = { ...outcome, reached: now, taken: true, ended: now };
    } else if (step === PERSON || step === TAKES) {
      outcome = {
        ...outcome,
        ended: now,
        personAnsweredAfter: now - (reached ?? now),
      };
    } else if (step === ANSWERS) {
      outcome =
        reached === null
          ? { ...outcome, answeredByAgentAlone: true }
          : { ...outcome, ended: now };
    } else if (step === CORRECTS) {
      outcome = { ...outcome, corrected: true };
    }
  }

  return outcome;
};
