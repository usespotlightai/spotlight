import { AnswerQuestionCommand } from '@change-review/application/commands/answer-question.command';
import { AnswerQuestionHandler } from '@change-review/application/commands/handlers/answer-question.handler';
// What a person reads under each question of a task's change stacks, as the stack is drafted again and pushes are stacked.
//
//   the first question is answered, then stands second    // → its answer stands under it there
//   another question took its place, and is answered    // → both show their own answer
//   the page still shows the questions of the first draft    // → an answer goes to the question that was read, or nowhere
//   the same question is answered on two servers at once    // → one answer stays, graded once
import type { AnswerGraderPort } from '@change-review/application/ports/answer-grader.port';
import { SESSION_WAITING } from '@change-review/application/ports/session-waiting';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import { WorkAnswerGrades } from '@change-review/application/services/work-answer-grades.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { shownAnswerFor } from '@change-review/domain/services/shown-answer';
import type { GradingRound } from '@change-review/domain/value-objects/grading-round.vo';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WAIT_MS } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  answersInMemory,
  begunStack,
  SILENT,
  stacksInMemory,
} from './change-stacks-in-memory';
import { noting, saying, seen } from './histories';

// Every question, and what is expected. The last two ask what the first does, and expect something else.
const QUESTIONS = {
  who: { question: 'Who signs?', answer: 'The member.' },
  when: { question: 'When is it sent?', answer: 'At once.' },
  why: { question: 'Why twice?', answer: 'It may be lost.' },
  'who, expecting another': {
    question: 'Who signs?',
    answer: 'The integration.',
  },
  'who, expecting a third': { question: 'Who signs?', answer: 'Nobody.' },
} as const;

type Asked = keyof typeof QUESTIONS;

type Draft = readonly [Asked, Asked];

const FIRST: Draft = ['who', 'when'];

const PUSHED: Draft = ['who', 'why'];

const REDRAFTS = {
  'drafted again: why, who': ['why', 'who'],
  'drafted again: who expecting another, when': [
    'who, expecting another',
    'when',
  ],
  'drafted again: who expecting a third, when': [
    'who, expecting a third',
    'when',
  ],
  'drafted again: when, why': ['when', 'why'],
} as const satisfies Readonly<Record<string, Draft>>;

type Redraft = keyof typeof REDRAFTS;

const ANSWERS = [
  'the first is answered',
  'the second is answered',
  'the first is not known',
  'the first is answered twice at once',
  'the first is answered on the page of the first draft',
  'the first is not known on the page of the first draft',
  'the first of the push is answered',
] as const;

type Answering = (typeof ANSWERS)[number];

type Step = Redraft | Answering | 'a push is stacked' | 'answers are graded';

const ALL: readonly Step[] = [
  'drafted again: why, who',
  'drafted again: who expecting another, when',
  'drafted again: who expecting a third, when',
  'drafted again: when, why',
  ...ANSWERS,
  'a push is stacked',
  'answers are graded',
];

const isRedraft = (step: Step): step is Redraft => step in REDRAFTS;

const ALREADY = 'You already answered this question.';

const CHANGED =
  'This question changed since you read it. Please read it again, then answer.';

interface Given {
  readonly asked: Asked;
  readonly reply: string | null;
}

interface Sofar {
  readonly draft: Draft;
  readonly pushed: boolean;
  readonly given: readonly Given[];
  // What the person is told, for each answer that is not kept.
  readonly refused: readonly string[];
}

const BEGUN: Sofar = { draft: FIRST, pushed: false, given: [], refused: [] };

const replyAt = (at: number): string => `Reply ${at + 1}.`;

const answeredWith = (
  now: Sofar,
  asked: Asked | null,
  reply: string | null,
): Sofar =>
  asked === null
    ? { ...now, refused: [...now.refused, CHANGED] }
    : now.given.some((each) => each.asked === asked)
      ? { ...now, refused: [...now.refused, ALREADY] }
      : { ...now, given: [...now.given, { asked, reply }] };

// What each step leaves, by the rule: a question is answered once, and an answer is about the question that was read.
const after = (now: Sofar, step: Step, at: number): Sofar | null => {
  if (isRedraft(step)) {
    const draft: Draft = REDRAFTS[step];

    return draft === now.draft ? null : { ...now, draft };
  }

  const reply = replyAt(at);
  const [first, second] = now.draft;

  switch (step) {
    case 'a push is stacked':
      return now.pushed ? null : { ...now, pushed: true };
    case 'answers are graded':
      return now.given.length === 0 ? null : now;
    case 'the first is answered':
      return answeredWith(now, first, reply);
    case 'the second is answered':
      return answeredWith(now, second, reply);
    case 'the first is not known':
      return answeredWith(now, first, null);
    case 'the first is answered twice at once':
      return answeredWith(answeredWith(now, first, reply), first, reply);
    case 'the first is answered on the page of the first draft':
    case 'the first is not known on the page of the first draft':
      // The page shows the words of a question, not what is expected.
      return answeredWith(
        now,
        QUESTIONS[first].question === QUESTIONS.who.question ? first : null,
        step === 'the first is answered on the page of the first draft'
          ? reply
          : null,
      );
    case 'the first of the push is answered':
      return now.pushed ? answeredWith(now, PUSHED[0], reply) : null;
  }
};

const histories = (() => {
  const from = (
    now: Sofar,
    steps: readonly Step[],
  ): readonly (readonly Step[])[] => [
    steps,
    ...(steps.length === 4
      ? []
      : ALL.flatMap((step) => {
          const next = after(now, step, steps.length);

          return next ? from(next, [...steps, step]) : [];
        })),
  ];

  return from(BEGUN, []).filter((steps) => steps.length > 0);
})();

const verdictFor = (reply: string) =>
  reply === replyAt(1) ? ('missed' as const) : ('right' as const);

const feedbackOn = (question: string, expected: string, reply: string) =>
  `${reply} to ${question} against ${expected}`;

// Two layers with one question in each.
const drafted = ([first, second]: Draft): readonly DraftedCohort[] => [
  {
    kind: 'change',
    title: 'Sign messages',
    intent: 'Sign messages as their member',
    layers: [first, second].map((asked, at) => ({
      title: `Layer ${at + 1}`,
      summary: `Layer ${at + 1}`,
      dependsOn: [],
      hunks: [{ hunk: `h${at + 1}` }],
      notes: [{ path: at === 0 ? 'a.ts' : 'b.ts', note: 'Why it changes' }],
      questions: [{ ...QUESTIONS[asked], hunks: [`h${at + 1}`] }],
    })),
  },
];

oracleProperty({
  id: 'change-review-answered-questions',
  law: {
    statement:
      'A person answers each question of a task once, in whichever stack it stands and wherever a new draft puts it. Under each question stands their own answer to it, with its grade, also after they answered the question that took its place. A question that asks the same and now expects something else shows the earlier answer as outdated until it is answered again. An answer is about the question that the person read: when another one stands in its place by then, it is refused and nothing is kept, also when it says that the person does not know. Whoever is refused is told which of the two it was. An outdated answer does not show what is expected now. Each answer in words is graded once, against its own question; one that is not known is not graded.',
    authority:
      "shown-answer.spec.ts: 'is the answer to the question as it is asked now, from any stack of the task and repository' and 'is the latest earlier answer once the expected answer changed, without its feedback or expected answer'. answer-question.handler.spec.ts: 'refuses a second answer to the same question' and 'refuses an answer the reviewer already gave on the task’s earlier stack'. question-answer.aggregate.spec.ts: 'counts “I don’t know” as missed at once, with nothing to grade'. That an answer is not lost to the question that took its place, and is never filed under a question the person did not read, are the rules this oracle came with.",
    limits:
      'One person, two stacks of one repository, two questions in each, up to four steps. Sessions always give a grade: what comes of one that fails is in question-answer.aggregate.spec.ts. Stacks without a task, other repositories and other people are in shown-answer.spec.ts and answer-question.handler.spec.ts.',
  },
  owns: [
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.given',
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.refuseIfAnsweredIn',
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.graded',
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.gradingRound',
    'src/contexts/change-review/domain/services/shown-answer.ts#shownAnswerFor',
  ],
  histories,
  label: (steps) => steps.join('; '),
  model: (steps) => {
    const last = steps.reduce<Sofar>(
      (now, step, at) => after(now, step, at) ?? now,
      BEGUN,
    );
    const shown = (asked: Asked) => {
      const { question, answer } = QUESTIONS[asked];
      const same = last.given.filter(
        (each) => QUESTIONS[each.asked].question === question,
      );
      const own = same.find((each) => each.asked === asked);
      const found = own ?? itemAt(same, same.length - 1);

      return found
        ? {
            reply: found.reply,
            verdict: found.reply === null ? 'missed' : verdictFor(found.reply),
            feedback:
              own?.reply === undefined || own.reply === null
                ? null
                : feedbackOn(question, answer, own.reply),
            // What is expected now stays hidden until the question as it is now is answered.
            expected: own ? answer : null,
            grading: 'graded',
            outdated: own === undefined,
          }
        : null;
    };
    const standing = [...last.draft, ...(last.pushed ? PUSHED : [])].map(shown);

    return {
      shown: standing,
      // As long as no server graded any, an answer in words waits for its grade.
      ungraded: steps.includes('answers are graded')
        ? null
        : standing.map(
            (each) =>
              each &&
              (each.reply === null
                ? each
                : {
                    ...each,
                    verdict: null,
                    feedback: null,
                    grading: 'pending',
                  }),
          ),
      refused: last.refused,
      graded: last.given
        .flatMap(({ asked, reply }) =>
          reply === null
            ? []
            : [
                feedbackOn(
                  QUESTIONS[asked].question,
                  QUESTIONS[asked].answer,
                  reply,
                ),
              ],
        )
        .sort(),
    };
  },
  driver: noting(async (steps, observe) => {
    let time = Date.UTC(2026, 11, 16, 10);
    let ids = 0;
    const refused: string[] = [];
    // What another server does just before the next answer is written.
    const meanwhile: (() => Promise<void>)[] = [];
    const clock = { now: () => new Date(time), sleep: async () => undefined };
    const stacks = stacksInMemory();
    const answers = answersInMemory(async () => {
      await meanwhile.shift()?.();
    });
    const sessions = new Map<string, string>();
    const grader: AnswerGraderPort = {
      grade: async ({ round, question, expected, reply }) => {
        const key = keyOf(round);

        if (!sessions.has(key)) {
          sessions.set(key, feedbackOn(question, expected, reply));
          return SESSION_WAITING;
        }

        return {
          status: 'graded',
          grade: {
            verdict: verdictFor(reply),
            feedback: feedbackOn(question, expected, reply),
          },
          usage: null,
        };
      },
      gradeOf: async () => null,
    };
    const keyOf = (round: GradingRound) =>
      `${round.answerId.value} ${round.answeredAt.getTime()} ${round.attempt}`;
    const grades = new WorkAnswerGrades(
      answers.repository,
      stacks.repository,
      grader,
      { inTransaction: (work) => work() },
      clock,
      SILENT,
      { report: () => undefined },
      telemetryInMemory(),
    );
    const handler = new AnswerQuestionHandler(
      partial<TeamWorkAccess>({ actingOnStack: async () => undefined }),
      stacks.repository,
      answers.repository,
      { generate: () => `answer_${(ids += 1)}` },
      clock,
    );
    const stackNamed = (id: string): ChangeStack | undefined =>
      stacks.all().find((each) => each.id.value === id);
    const questionsOf = (stack: ChangeStack | undefined) =>
      (stack?.cohorts ?? [])
        .flatMap((cohort) => cohort.layers)
        .flatMap((layer) => layer.questions);
    const answer = async (
      stack: string,
      slot: 0 | 1,
      reply: string | null,
      read = questionsOf(stackNamed(stack))[slot].question,
    ) => {
      try {
        await handler.execute(
          new AnswerQuestionCommand(
            'team_1',
            stack,
            `c1.l${slot + 1}.q1`,
            'user_1',
            reply,
            read,
          ),
        );
      } catch (error) {
        if (!(error instanceof ApplicationError)) {
          throw error;
        }
        refused.push(error.message);
      }
    };
    const grade = async () => {
      await grades.processDue();
      await grades.idle();
      time += WAIT_MS;
    };
    const stacked = (id: string, draft: Draft) =>
      stacks.repository.add(
        begunStack(id, clock.now()).want().propose(drafted(draft), clock.now()),
      );

    await stacked('first', FIRST);

    for (const [at, step] of steps.entries()) {
      const reply = replyAt(at);
      const stack = stackNamed('first');

      time += 1_000;

      if (isRedraft(step)) {
        if (stack) {
          await stacks.repository.save(
            stack
              .requestRedraft()
              .redrafted(drafted(REDRAFTS[step]), clock.now()),
          );
        }
        continue;
      }

      switch (step) {
        case 'a push is stacked':
          await stacked('pushed', PUSHED);
          break;
        case 'answers are graded':
          await grade();
          break;
        case 'the first is answered':
          await answer('first', 0, reply);
          break;
        case 'the second is answered':
          await answer('first', 1, reply);
          break;
        case 'the first is not known':
          await answer('first', 0, null);
          break;
        case 'the first is answered twice at once':
          meanwhile.push(() => answer('first', 0, reply));
          await answer('first', 0, reply);
          // Refused before it was written, so the other comes after it.
          await meanwhile.shift()?.();
          break;
        case 'the first is answered on the page of the first draft':
          await answer('first', 0, reply, QUESTIONS.who.question);
          break;
        case 'the first is not known on the page of the first draft':
          await answer('first', 0, null, QUESTIONS.who.question);
          break;
        case 'the first of the push is answered':
          await answer('pushed', 0, reply);
      }
    }
    const shownNow = () =>
      [stackNamed('first'), stackNamed('pushed')].flatMap((stack) =>
        questionsOf(stack).map((question) => {
          const shown =
            stack &&
            shownAnswerFor(
              question,
              {
                stackId: stack.id,
                taskId: stack.taskId,
                repository: stack.repository,
              },
              answers.all(),
            );

          return shown
            ? {
                reply: shown.reply,
                verdict: shown.verdict,
                feedback: shown.feedback,
                expected: shown.expected,
                grading: shown.grading,
                outdated: shown.outdated,
              }
            : null;
        }),
      );

    observe(
      'ungraded',
      steps.includes('answers are graded') ? null : shownNow(),
    );

    for (let left = 6; left > 0; left -= 1) {
      await grade();
    }

    observe('shown', shownNow());
    observe('refused', refused);
    observe('graded', [...sessions.values()].sort());
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'shown',
      'each question shows its own answer',
      seen(observations, 'shown'),
      expected.shown,
    ) ??
    differs(
      'ungraded',
      'an answer in words waits for its grade',
      seen(observations, 'ungraded'),
      expected.ungraded,
    ) ??
    differs(
      'refused',
      'a question is answered once, and as it was read',
      seen(observations, 'refused'),
      expected.refused,
    ) ??
    differs(
      'graded',
      'each answer is graded once, against its own question',
      seen(observations, 'graded'),
      expected.graded,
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
      name: 'an answer is lost',
      law: 'each question shows its own answer',
      history: { enumerated: 0 },
      corrupt: saying('shown', []),
    },
    {
      name: 'an answer is graded at once',
      law: 'an answer in words waits for its grade',
      history: { enumerated: 0 },
      corrupt: saying('ungraded', []),
    },
    {
      name: 'one is refused for nothing',
      law: 'a question is answered once, and as it was read',
      history: { enumerated: 0 },
      corrupt: saying('refused', [ALREADY, ALREADY]),
    },
    {
      name: 'one is graded for nothing',
      law: 'each answer is graded once, against its own question',
      history: { enumerated: 0 },
      corrupt: saying('graded', ['another']),
    },
  ],
});
