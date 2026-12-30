// What can become of a question that a run of the line asks, told as the events that Insights hears, and what the rule
// says about it. The rule is walked here step by step, in the order in which things happened.
import { TASK_ACTED_ON } from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import { TASK_AGENT_ANSWER_CORRECTED } from '@shared-kernel/application/integration-events/task-agent-answer-corrected.integration-event';
import { TASK_ANSWERED_BY_AGENT } from '@shared-kernel/application/integration-events/task-answered-by-agent.integration-event';
import { TASK_ASK_LEFT_TO_PEOPLE } from '@shared-kernel/application/integration-events/task-ask-left-to-people.integration-event';
import { TASK_ASKED } from '@shared-kernel/application/integration-events/task-asked.integration-event';
import { TASK_QUESTION_TAKEN } from '@shared-kernel/application/integration-events/task-question-taken.integration-event';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

type Step =
  | 'asks people'
  | 'asks its agent'
  | 'the agent leaves it to people'
  | 'a person ends it while the agent has it'
  | 'that person answered it'
  | 'a person ends it while an agent has it again'
  | 'the agent leaves it to people again'
  | 'a person answers'
  | 'an agent answers'
  | 'the next agent leaves it to people after an answer'
  | 'a person ends it after the answer of an agent'
  | 'a person corrects the agent'
  | 'a person sends the work back';

export type QuestionLife = readonly Step[];

const PEOPLE = 'asks people';
const AGENT = 'asks its agent';
const LEAVES = 'the agent leaves it to people';
const LEAVES_AGAIN = 'the agent leaves it to people again';
// They answer it, resolve it or move the task on.
const TAKES = 'a person ends it while the agent has it';
const BY_ANSWERING = 'that person answered it';
const TAKES_LATER = 'a person ends it while an agent has it again';
const PERSON = 'a person answers';
const ANSWERS = 'an agent answers';
// A person opened the conversation again after the answer, and an agent got it once more.
const LEAVES_ANSWERED = 'the next agent leaves it to people after an answer';
const TAKES_ANSWERED = 'a person ends it after the answer of an agent';
const CORRECTS = 'a person corrects the agent';
// Long after the question ended, and no answer to it.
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
  [PEOPLE, TAKES, BY_ANSWERING],
  // The agent still has it, or the line ended it.
  [AGENT],
  [AGENT, SENDS_BACK],
  // A person who resolved it can open it again. Then people have it.
  ...ONCE_WITH_PEOPLE.map((then) => [AGENT, TAKES, ...then] as const),
  [AGENT, TAKES, BY_ANSWERING],
  [AGENT, TAKES, BY_ANSWERING, SENDS_BACK],
  [AGENT, ANSWERS],
  [AGENT, ANSWERS, CORRECTS],
  [AGENT, ANSWERS, SENDS_BACK],
  [AGENT, ANSWERS, LEAVES_ANSWERED],
  [AGENT, ANSWERS, TAKES_ANSWERED],
  ...ONCE_WITH_PEOPLE.map((then) => [AGENT, LEAVES, ...then] as const),
  // A person hands it to an agent again.
  [AGENT, LEAVES, TAKES_LATER],
  [AGENT, LEAVES, TAKES_LATER, ANSWERS],
  [AGENT, LEAVES, LEAVES_AGAIN],
  [AGENT, LEAVES, LEAVES_AGAIN, PERSON],
  // Each time a person tags an agent there, that one can have it, and leave it or answer it.
  ...([PEOPLE, AGENT] as const).flatMap((had): readonly QuestionLife[] => [
    [had, LEAVES, LEAVES_AGAIN, ANSWERS],
    [had, LEAVES, LEAVES_AGAIN, TAKES_LATER],
    [had, LEAVES, LEAVES_AGAIN, ANSWERS, CORRECTS],
  ]),
  [PEOPLE, LEAVES, TAKES_LATER],
  [PEOPLE, LEAVES, LEAVES_AGAIN],
  [PEOPLE, LEAVES, LEAVES_AGAIN, PERSON],
];

// What a task told of one question, in its own order.
export type Told =
  | 'asks people'
  | 'asks its agent'
  | 'left'
  | 'taken'
  | 'answered'
  | 'corrected';

const WORDS: Readonly<Record<Told, readonly [Step, Step]>> = {
  'asks people': [PEOPLE, PEOPLE],
  'asks its agent': [AGENT, AGENT],
  left: [LEAVES, LEAVES_AGAIN],
  taken: [TAKES, TAKES_LATER],
  answered: [ANSWERS, ANSWERS],
  corrected: [CORRECTS, CORRECTS],
};

const KNOWN = new Set(QUESTION_LIVES.map((life) => life.join()));

// The lives above have it, so what they check holds for it too. A step that comes again counts once.
export const isKnownLife = (told: readonly Told[]): boolean => {
  const life: Step[] = [];

  for (const each of told) {
    const step = WORDS[each][life.includes(LEAVES) ? 1 : 0];

    if (!life.includes(step)) {
      life.push(step);
    }
  }

  return KNOWN.has(life.join());
};

export const MINUTE = 60_000;

const NEVER_BEFORE: Readonly<Record<Step, number>> = {
  [PEOPLE]: 0,
  [AGENT]: 0,
  [TAKES]: 4,
  [BY_ANSWERING]: 4,
  [LEAVES]: 15,
  [LEAVES_AGAIN]: 20,
  [TAKES_LATER]: 25,
  [PERSON]: 30,
  [ANSWERS]: 40,
  [LEAVES_ANSWERED]: 45,
  [TAKES_ANSWERED]: 45,
  [CORRECTS]: 50,
  [SENDS_BACK]: 60,
};

// In minutes after it was asked.
const minuteOf = (step: Step): number => NEVER_BEFORE[step];

// Why an agent left it, in the words of Work, and one that a server says that is newer than this one. Null: nobody knows.
export const REASONS = [
  'passed-on',
  'too-late',
  'run-failed',
  'said-nothing',
  'paused',
  'at-ceiling',
  'agent-gone',
  'stopped',
  'needs-a-person',
  'may-not-answer',
] as const;

type Reason = (typeof REASONS)[number];

export type SaidReason = Reason | 'a reason of a newer server' | null;

type Leaves =
  | 'the agent leaves it to people'
  | 'the agent leaves it to people again'
  | 'the next agent leaves it to people after an answer';

export type Reasons = Readonly<Record<Leaves, SaidReason>>;

// All different, so that a reason of the wrong time shows.
export const SOME_REASONS: Reasons = {
  [LEAVES]: 'too-late',
  [LEAVES_AGAIN]: 'passed-on',
  [LEAVES_ANSWERED]: 'run-failed',
};

export interface AskedQuestion {
  readonly life: QuestionLife;
  readonly askedAt: Date;
  readonly runId: string;
  readonly reasons?: Reasons;
}

export interface OnTask {
  readonly taskId: string;
  readonly workspaceId: string;
  readonly stationId: string;
}

export const heardOf = (
  { life, askedAt, runId, reasons = SOME_REASONS }: AskedQuestion,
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
      case TAKES_LATER:
      case TAKES_ANSWERED:
        return {
          kind: TASK_QUESTION_TAKEN,
          ...on,
          askedAt: asked,
          at,
        } as DomainEvent;
      case BY_ANSWERING:
      case PERSON:
        return acted;
      case SENDS_BACK:
        return { ...acted, action: 'sent-back' } as DomainEvent;
      case LEAVES:
      case LEAVES_AGAIN:
      case LEAVES_ANSWERED:
        return {
          kind: TASK_ASK_LEFT_TO_PEOPLE,
          ...on,
          at,
          askedAt: asked,
          ...(reasons[step] === null ? {} : { because: reasons[step] }),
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
  // How long people let it wait for the person who ended it.
  readonly personAnsweredAfter: number | null;
  readonly answeredByAgentAlone: boolean;
  // Its agent had it first and left it. Why: the first time that it did.
  readonly left: boolean;
  readonly because: Reason | null;
  readonly corrected: boolean;
}

export const outcomeOf = (
  life: QuestionLife,
  reasons = SOME_REASONS,
): QuestionOutcome => {
  let outcome: QuestionOutcome = {
    reached: null,
    taken: false,
    ended: null,
    personAnsweredAfter: null,
    answeredByAgentAlone: false,
    left: false,
    because: null,
    corrected: false,
  };

  for (const step of life) {
    const now = minuteOf(step);
    const { reached, ended } = outcome;

    if (step === PEOPLE) {
      outcome = { ...outcome, reached: now };
    } else if (step === LEAVES && reached === null) {
      outcome = {
        ...outcome,
        reached: now,
        left: true,
        because: REASONS.find((each) => each === reasons[LEAVES]) ?? null,
      };
    } else if (step === TAKES && reached === null) {
      outcome = { ...outcome, reached: now, taken: true, ended: now };
    } else if (
      ended === null &&
      (step === PERSON ||
        step === BY_ANSWERING ||
        step === TAKES ||
        step === TAKES_LATER)
    ) {
      outcome = {
        ...outcome,
        ended: now,
        personAnsweredAfter: now - (reached ?? now),
      };
    } else if (step === ANSWERS) {
      outcome =
        reached === null
          ? { ...outcome, answeredByAgentAlone: true }
          : { ...outcome, ended: ended ?? now };
    } else if (step === CORRECTS) {
      outcome = { ...outcome, corrected: true };
    }
  }

  return outcome;
};
