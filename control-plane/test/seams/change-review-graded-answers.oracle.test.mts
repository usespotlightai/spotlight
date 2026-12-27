// What becomes of an answer in words when servers stop, sessions fail and the stack is drafted again.
//
//   a server orders a session and stops, the session grades the answer    // → the next server uses that grade
//   … and it still runs when the next server comes    // → that one orders its own, and the first grade of the two counts
//   the fourth server stops as well    // → one last look, before the answer stays without a grade
//   a session fails to be read, once or every time    // → as if it gave no grade, and no other answer waits for it
//   the question expects something else now, and is answered again    // → each answer gets a grade of its own sessions
import { setImmediate } from 'node:timers/promises';

import type {
  AssistOrder,
  AssistSessionStatesPort,
  AssistSessionsPort,
  AssistState,
} from '@assist/application/ports/assist-sessions.port';
import { AnswerQuestionCommand } from '@change-review/application/commands/answer-question.command';
import { AnswerQuestionHandler } from '@change-review/application/commands/handlers/answer-question.handler';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import { WakeSessionWaits } from '@change-review/application/services/wake-session-waits.service';
import { WorkAnswerGrades } from '@change-review/application/services/work-answer-grades.service';
import type { QuestionAnswerRepository } from '@change-review/domain/repositories/question-answer.repository';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { AssistAnswerGrader } from '@change-review/infrastructure/answers/assist-answer.grader';
import { AssistRounds } from '@change-review/infrastructure/assist/assist-rounds';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  answersInMemory,
  begunStack,
  SILENT,
  stacksInMemory,
} from './change-stacks-in-memory';
import { noting, saying, seen } from './histories';

const SETTLINGS = {
  'the first session grades it': { which: 'first', as: 'graded' },
  'the last session grades it': { which: 'last', as: 'graded' },
  'the last session fails': { which: 'last', as: 'failed' },
  'the last session submits something else': { which: 'last', as: 'other' },
  'no harness runs the last session': { which: 'last', as: 'no harness' },
} as const;

type Settling = keyof typeof SETTLINGS;

const ASKS_AND_STOPS = 'a server asks for a session, and stops';

const CANNOT_SAVE = 'a server works, and cannot save what it found';

const ANSWERED_AGAIN =
  'the question expects something else, and is answered again';

const STEPS = [
  'a server works',
  ASKS_AND_STOPS,
  CANNOT_SAVE,
  'half an hour passes',
  'a day passes',
  'the first session grades it',
  'the last session grades it',
  'the last session fails',
  'the last session submits something else',
  'no harness runs the last session',
  ANSWERED_AGAIN,
  'a session grades the new answer',
] as const;

type Step = (typeof STEPS)[number];

const isSettling = (step: Step): step is Settling => step in SETTLINGS;

const LOST = [ASKS_AND_STOPS, 'half an hour passes'] as const;

const STARTS = {
  answered: [],
  'left by a server': LOST,
  'left by three servers': [...LOST, ...LOST, ...LOST],
  'answered twice, and both left': [...LOST, ANSWERED_AGAIN, ...LOST],
  'answered twice, and only the first has no try left': [
    ...LOST,
    ...LOST,
    ...LOST,
    ANSWERED_AGAIN,
    ...LOST,
  ],
} as const satisfies Readonly<Record<string, readonly Step[]>>;

type Start = keyof typeof STARTS;

const ALL_STARTS = [
  'answered',
  'left by a server',
  'left by three servers',
  'answered twice, and both left',
] as const satisfies readonly Start[];

// How often the sessions of the first answer cannot be read.
type Unreadable = 'never' | 'once' | 'always';

const MINUTE = 60_000;

const HALF_AN_HOUR = 30 * MINUTE;

const DAY = 24 * 60 * MINUTE;

const FIVE_MINUTES = 5 * MINUTE;

const MOST_TRIES = 4;

type SessionState = 'running' | 'graded' | 'failed' | 'other' | 'no harness';

// One answer by the rule. A server that has it keeps it for half an hour, one that waits looks again after a minute.
interface Graded {
  readonly phase: 'pending' | 'graded' | 'failed';
  // The number of the session whose grade it has.
  readonly by: number | null;
  readonly tries: number;
  readonly due: number;
  readonly waits: number | null;
  // By the try that ordered them.
  readonly sessions: Readonly<Partial<Record<number, SessionState>>>;
  // From now on.
  readonly unreadable: Unreadable;
}

const GIVEN: Graded = {
  phase: 'pending',
  by: null,
  tries: 0,
  due: 0,
  waits: null,
  sessions: {},
  unreadable: 'never',
};

const LAST_TRIES = [1, 2, 3, 4] as const;

const graded = (now: Graded, by: number): Graded => ({
  ...now,
  phase: 'graded',
  by,
});

const givenUp = (now: Graded): Graded => ({ ...now, phase: 'failed' });

const isOver = ({ tries, waits, due }: Graded): boolean =>
  tries === MOST_TRIES || (waits !== null && due - waits > DAY);

// Before, a server read no session but that of its own try, and gave up without a look.
type Rule = 'looks first' | 'as before';

// It looks at the sessions of the tries in their order. One it cannot read is skipped.
const foundIn = (now: Graded, before: number): number | null =>
  now.unreadable === 'always'
    ? null
    : (LAST_TRIES.find(
        (each) =>
          each > (now.unreadable === 'once' ? 1 : 0) &&
          each < before &&
          now.sessions[each] === 'graded',
      ) ?? null);

const looked = (now: Graded): Graded => ({
  ...now,
  unreadable: now.unreadable === 'once' ? 'never' : now.unreadable,
});

const lastLook = (now: Graded, rule: Rule): Graded => {
  const found = rule === 'looks first' ? foundIn(now, MOST_TRIES + 1) : null;

  return found === null ? givenUp(now) : graded(looked(now), found);
};

const retried = (now: Graded, time: number, rule: Rule): Graded =>
  isOver(now)
    ? lastLook(now, rule)
    : {
        ...now,
        waits: null,
        due: time + (MINUTE / 2) * 2 ** (now.tries - 1),
      };

type Server = 'works' | 'stops' | 'cannot save';

const worked = (
  before: Graded,
  time: number,
  server: Server,
  rule: Rule,
): Graded => {
  if (before.phase !== 'pending' || time < before.due) {
    return before;
  }
  if (isOver(before)) {
    return lastLook(before, rule);
  }

  const tries = before.tries + 1;
  const leased: Graded = { ...before, tries, due: time + HALF_AN_HOUR };
  const found = rule === 'looks first' ? foundIn(leased, tries) : null;
  // The first try has no earlier session to look at.
  const now = tries > 1 ? looked(leased) : leased;

  if (found !== null) {
    return server === 'cannot save'
      ? retried(now, time, rule)
      : graded(now, found);
  }

  const session = now.sessions[tries] ?? 'running';
  const asked: Graded = {
    ...now,
    sessions: { ...now.sessions, [tries]: session },
  };

  if (server === 'stops') {
    return asked;
  }
  if (server === 'cannot save') {
    return retried(asked, time, rule);
  }

  switch (session) {
    case 'running':
      return {
        ...asked,
        tries: before.tries,
        due: time + MINUTE,
        waits: asked.waits ?? time,
      };
    case 'graded':
      return graded(asked, tries);
    case 'no harness':
      return givenUp(asked);
    case 'failed':
    case 'other':
      return isOver(asked) ? givenUp(asked) : retried(asked, time, rule);
  }
};

// It wakes an answer that waits, and none that a server has.
const settled = (
  now: Graded,
  session: number,
  as: SessionState,
  time: number,
): Graded => ({
  ...now,
  sessions: { ...now.sessions, [session]: as },
  due:
    now.phase === 'pending' && now.waits !== null && now.due - time <= MINUTE
      ? time
      : now.due,
});

const runningIn = (now: Graded): readonly number[] =>
  LAST_TRIES.filter((each) => now.sessions[each] === 'running');

interface World {
  readonly time: number;
  readonly first: Graded;
  // The answer to the question as it is after the new draft.
  readonly second: Graded | null;
}

const begunWith = (unreadable: Unreadable): World => ({
  time: 0,
  first: { ...GIVEN, unreadable },
  second: null,
});

const both = (now: World, change: (answer: Graded) => Graded): World => ({
  ...now,
  first: change(now.first),
  second: now.second && change(now.second),
});

const sessionOf = (now: Graded, which: 'first' | 'last'): number | null => {
  const running = runningIn(now);

  return itemAt(running, which === 'first' ? 0 : running.length - 1) ?? null;
};

const SERVERS = {
  'a server works': 'works',
  [ASKS_AND_STOPS]: 'stops',
  [CANNOT_SAVE]: 'cannot save',
} as const satisfies Partial<Record<Step, Server>>;

const isServer = (step: Step): step is keyof typeof SERVERS => step in SERVERS;

// What a step does to a world. A session has the same number in both rules, as long as both wait for a grade.
const after = (
  before: World,
  step: Step,
  rule: Rule,
  // The session that the step is about.
  about: number | null,
): World => {
  const now: World = { ...before, time: before.time + FIVE_MINUTES };

  if (isServer(step)) {
    return both(now, (answer) => worked(answer, now.time, SERVERS[step], rule));
  }
  if (isSettling(step)) {
    return about === null
      ? now
      : {
          ...now,
          first: settled(now.first, about, SETTLINGS[step].as, now.time),
        };
  }

  switch (step) {
    case 'half an hour passes':
      return { ...now, time: now.time + HALF_AN_HOUR };
    case 'a day passes':
      return { ...now, time: now.time + DAY + HALF_AN_HOUR };
    case ANSWERED_AGAIN:
      return { ...now, second: { ...GIVEN, due: now.time } };
    case 'a session grades the new answer':
      return about === null || !now.second
        ? now
        : { ...now, second: settled(now.second, about, 'graded', now.time) };
  }
};

const aboutOf = (now: World, step: Step): number | null =>
  isSettling(step)
    ? sessionOf(now.first, SETTLINGS[step].which)
    : step === 'a session grades the new answer' && now.second
      ? sessionOf(now.second, 'first')
      : null;

const canFollow = (now: World, step: Step, last: Step | undefined): boolean => {
  const waiting = [now.first, now.second].filter(
    (each) => each?.phase === 'pending',
  );

  if (isServer(step)) {
    return waiting.some((each) => each && each.due <= now.time + FIVE_MINUTES);
  }
  if (isSettling(step)) {
    // With one session, the first is the last.
    return (
      aboutOf(now, step) !== null &&
      (step !== 'the last session grades it' || runningIn(now.first).length > 1)
    );
  }

  switch (step) {
    case 'half an hour passes':
      return waiting.some((each) => each && each.due > now.time + FIVE_MINUTES);
    case 'a day passes':
      return waiting.length > 0 && last !== 'a day passes';
    case ANSWERED_AGAIN:
      return now.second === null;
    case 'a session grades the new answer':
      return aboutOf(now, step) !== null;
  }
};

interface History {
  readonly start: Start;
  readonly steps: readonly Step[];
  // Once the start is over.
  readonly unreadable: Unreadable;
}

const unreadableFrom = (now: World, unreadable: Unreadable): World => ({
  ...now,
  first: { ...now.first, unreadable },
});

// Both rules over the same history, after each step.
const told = ({ start, steps, unreadable }: History) => {
  const worlds: { readonly now: World; readonly asBefore: World }[] = [];
  let now = begunWith('never');
  let asBefore = now;

  for (const [at, step] of [...STARTS[start], ...steps].entries()) {
    if (at === STARTS[start].length) {
      now = unreadableFrom(now, unreadable);
    }

    const about = aboutOf(now, step);

    now = after(now, step, 'looks first', about);
    asBefore = after(asBefore, step, 'as before', about);
    worlds.push({ now, asBefore });
  }

  return { now, asBefore, worlds };
};

const MOST_STEPS = 4;

const historiesFrom = (
  start: Start,
  unreadable: Unreadable,
  most: number,
): readonly History[] => {
  const from = (now: World, steps: readonly Step[]): readonly History[] => [
    { start, steps, unreadable },
    ...(steps.length === most
      ? []
      : STEPS.flatMap((step) =>
          canFollow(now, step, itemAt(steps, steps.length - 1))
            ? from(after(now, step, 'looks first', aboutOf(now, step)), [
                ...steps,
                step,
              ])
            : [],
        )),
  ];

  return from(
    unreadableFrom(told({ start, steps: [], unreadable }).now, unreadable),
    [],
  );
};

const histories = [
  ...ALL_STARTS.flatMap((start) => historiesFrom(start, 'never', MOST_STEPS)),
  ...historiesFrom('left by a server', 'once', 3),
  ...historiesFrom('left by a server', 'always', 2),
  ...(['once', 'always'] as const).flatMap((unreadable) => [
    ...historiesFrom(
      'answered twice, and only the first has no try left',
      unreadable,
      2,
    ),
  ]),
];

const REPLIES = ['The first reply.', 'The second reply.'] as const;

const gradeOf = (reply: string, session: number): string =>
  `Session ${session} read: ${reply}`;

const shownOf = (now: Graded, reply: string) => ({
  grading: now.phase,
  feedback: now.by === null ? null : gradeOf(reply, now.by),
});

const standingOf = ({ first, second }: World) => [
  shownOf(first, REPLIES[0]),
  ...(second ? [shownOf(second, REPLIES[1])] : []),
];

const orderedOf = ({ first, second }: World) =>
  [first, second].flatMap((each, at) =>
    each
      ? Object.keys(each.sessions).map(
          (session) => `${REPLIES[at === 0 ? 0 : 1]} ${session}`,
        )
      : [],
  );

const isGraded = (now: World): readonly boolean[] => [
  now.first.phase === 'graded',
  now.second?.phase === 'graded',
];

const asking = (answer: string): readonly DraftedCohort[] => [
  {
    kind: 'change',
    title: 'Sign messages',
    intent: 'Sign messages as their member',
    layers: [
      {
        title: 'Sign them',
        summary: 'Signs them',
        dependsOn: [],
        hunks: [{ hunk: 'h1' }, { hunk: 'h2' }],
        notes: ['a.ts', 'b.ts'].map((path) => ({
          path,
          note: 'Why it changes',
        })),
        questions: [{ question: 'Who signs?', answer, hunks: ['h1'] }],
      },
    ],
  },
];

const sorted = (all: readonly string[]): readonly string[] =>
  [...all].sort((one, other) => one.localeCompare(other));

const isListOf = (value: unknown): value is readonly (readonly boolean[])[] =>
  Array.isArray(value);

oracleProperty({
  id: 'change-review-graded-answers',
  law: {
    statement:
      'An answer in words is graded by a session, in at most four tries, each with a session of its own. Before a server orders one, it looks whether a session of an earlier try gave a grade, as a server that stopped, or could not save, may have left one. That grade counts, and no other session is ordered. It looks once more before an answer is given up after the fourth try, or after a day of waiting. A session that cannot be read counts as one without a grade, and no other answer waits for it. A session that still runs, failed or submitted something else gives no grade, and another one is ordered as before. A grade is always about the reply that its session read: an answer given again, after the question came to expect something else, never takes the grade of the one before. No answer orders more sessions than when no server looked, and none gets its grade later.',
    authority:
      "work-answer-grades.service.spec.ts: 'grades again in a new round after a session gave no grade, then gives up' and 'waits for its session in the same round without spending attempts'. pending-job.vo.ts holds the four attempts, the half hour of a lease and the day of waiting. That a grade a lost server left is used, and that nobody pays or waits more for it, are the rules this oracle came with.",
    limits:
      'One person and one question, answered at most twice, up to four steps from each of four starts, at least five minutes apart. A server that comes back after another one took over is turned away by the version of the answer, as in change-review-stack-drafting. The time a grade lies ready until the half hour of a lost server is over is as before. What the other sessions of an answer cost is not counted, as before. That the look orders no session is in assist-sessions.service.spec.ts. A session that cannot be read is one of the first answer, over up to three steps from two starts. What a failed query does to a transaction is in unreadable-grading-sessions.e2e-spec.ts. The rule before is written here, and was held against the code before.',
  },
  owns: [
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.leaseJob',
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.scheduleRetry',
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.gradingFailed',
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.earlierRounds',
    'src/contexts/change-review/domain/aggregates/question-answer.aggregate.ts#QuestionAnswer.orderedRounds',
    'src/contexts/change-review/application/services/work-answer-grades.service.ts#WorkAnswerGrades.processDue',
  ],
  histories,
  label: ({ start, steps, unreadable }) =>
    [
      `${start}:`,
      ...(unreadable === 'never' ? [] : [`(unreadable ${unreadable})`]),
      steps.join('; ') || 'nothing more',
    ].join(' '),
  model: (history) => {
    const { now, asBefore, worlds } = told(history);

    return {
      stands: standingOf(now),
      ordered: sorted(orderedOf(now)),
      graded: worlds.map((each) => isGraded(each.now)),
      asBefore: {
        stands: standingOf(asBefore),
        ordered: sorted(orderedOf(asBefore)),
        graded: worlds.map((each) => isGraded(each.asBefore)),
      },
    };
  },
  driver: noting(async (history, observe) => {
    const { start, steps, unreadable } = history;
    let failsToRead: Unreadable = 'never';
    const begun = Date.UTC(2026, 11, 16, 10);
    let time = begun;
    let ids = 0;
    let server: Server = 'works';
    const saves = new Map<string, number>();
    const clock = { now: () => new Date(time), sleep: async () => undefined };
    const stacks = stacksInMemory();
    const stored = answersInMemory();
    const answers = partial<QuestionAnswerRepository>({
      ...stored.repository,
      save: async (answer) => {
        const nth = (saves.get(answer.id.value) ?? 0) + 1;

        saves.set(answer.id.value, nth);
        // The first takes the answer, the second keeps what was found.
        if (server === 'cannot save' && nth === 2) {
          throw new Error('The database did not answer.');
        }
        await stored.repository.save(answer);
      },
    });
    const sessions = new Map<
      string,
      { reply: string; number: number; purpose: string; state: AssistState }
    >();
    const placeOf = ({
      workspaceId,
      purpose,
      key,
    }: Pick<AssistOrder, 'workspaceId' | 'purpose' | 'key'>) =>
      `${workspaceId} ${purpose} ${key}`;
    const keys = new Map<string, string>();
    const assist: AssistSessionsPort & AssistSessionStatesPort = {
      request: async (order) => {
        const place = placeOf(order);
        const reply =
          REPLIES.find((each) =>
            Object.values(order.files).some((file) => file.includes(each)),
          ) ?? 'no reply';

        if (!sessions.has(place)) {
          keys.set(place, order.key);
          sessions.set(place, {
            reply,
            number: Number(order.key.slice(order.key.lastIndexOf(':') + 1)),
            purpose: order.purpose,
            state: { status: 'waiting', since: clock.now() },
          });
        }
        if (server === 'stops') {
          await new Promise(() => undefined);
        }

        return (
          sessions.get(place)?.state ?? {
            status: 'waiting',
            since: clock.now(),
          }
        );
      },
      stateOf: async (session) => {
        if (failsToRead !== 'never' && session.key.startsWith('answer_1:')) {
          failsToRead = failsToRead === 'once' ? 'never' : failsToRead;
          throw new Error('The session was submitted without a result.');
        }

        return sessions.get(placeOf(session))?.state ?? null;
      },
    };
    const aServer = () =>
      new WorkAnswerGrades(
        answers,
        stacks.repository,
        new AssistAnswerGrader(assist),
        { inTransaction: (work) => work() },
        clock,
        SILENT,
        { report: () => undefined },
        telemetryInMemory(),
      );
    const wakes = new WakeSessionWaits(
      new AssistRounds(),
      stacks.repository,
      stored.repository,
      { inTransaction: (work) => work() },
      clock,
    );
    const handler = new AnswerQuestionHandler(
      partial<TeamWorkAccess>({ actingOnStack: async () => undefined }),
      stacks.repository,
      stored.repository,
      { generate: () => `answer_${(ids += 1)}` },
      clock,
    );
    const answered = (reply: string) =>
      handler.execute(
        new AnswerQuestionCommand(
          'team_1',
          'stack_1',
          'c1.l1.q1',
          'user_1',
          reply,
          'Who signs?',
        ),
      );
    const settle = async (
      reply: string,
      number: number | null,
      as: SessionState,
    ) => {
      for (const [place, session] of sessions) {
        if (session.reply !== reply || session.number !== number) {
          continue;
        }

        session.state =
          as === 'graded' || as === 'other'
            ? {
                status: 'submitted',
                result:
                  as === 'graded'
                    ? { verdict: 'right', feedback: gradeOf(reply, number) }
                    : { score: 1 },
                usage: null,
                model: 'claude-code',
              }
            : {
                status: 'failed',
                reason: as === 'failed' ? 'run-failed' : 'no-harness',
                usage: null,
              };
        await wakes.settled({
          purpose: session.purpose,
          key: keys.get(place) ?? '',
        });
      }
    };
    const shown = () =>
      [...stored.all()]
        .sort((one, other) => one.id.value.localeCompare(other.id.value))
        .map((each) => ({ grading: each.grading, feedback: each.feedback }));

    await stacks.repository.add(
      begunStack('stack_1', clock.now())
        .want()
        .propose(asking('The member.'), clock.now()),
    );
    await answered(REPLIES[0]);

    const gradedSoFar: boolean[][] = [];
    let now = begunWith('never');

    for (const [at, step] of [...STARTS[start], ...steps].entries()) {
      if (at === STARTS[start].length) {
        now = unreadableFrom(now, unreadable);
        failsToRead = unreadable;
      }

      // Which session the step is about is part of the history.
      const about = aboutOf(now, step);

      now = after(now, step, 'looks first', about);
      time = begun + now.time;

      if (isServer(step)) {
        server = SERVERS[step];
        saves.clear();

        const working = aServer();

        await working.processDue();
        if (server === 'stops') {
          await setImmediate();
          await setImmediate();
        } else {
          await working.idle();
        }
        server = 'works';
      } else if (isSettling(step)) {
        await settle(REPLIES[0], about, SETTLINGS[step].as);
      } else if (step === 'a session grades the new answer') {
        await settle(REPLIES[1], about, 'graded');
      } else if (step === ANSWERED_AGAIN) {
        const stack = itemAt(stacks.all(), 0);

        if (stack) {
          await stacks.repository.save(
            stack
              .requestRedraft()
              .redrafted(asking('The integration.'), clock.now()),
          );
        }
        await answered(REPLIES[1]);
      }

      const all = shown().map((each) => each.grading === 'graded');

      gradedSoFar.push([itemAt(all, 0) ?? false, itemAt(all, 1) ?? false]);
    }

    observe('stands', shown());
    observe(
      'ordered',
      sorted(
        [...sessions.values()].map((each) => `${each.reply} ${each.number}`),
      ),
    );
    observe('graded', gradedSoFar);
  }),
  check: (_history, observations, expected): Verdict => {
    const ordered = seen(observations, 'ordered');
    const count = Array.isArray(ordered) ? ordered.length : Number.NaN;
    const gradedAt = seen(observations, 'graded');
    const later = expected.asBefore.graded.flatMap((answers, step) =>
      answers.flatMap((was, answer) =>
        was &&
        isListOf(gradedAt) &&
        !(itemAt(itemAt(gradedAt, step) ?? [], answer) ?? false)
          ? [`answer ${answer + 1} after step ${step + 1}`]
          : [],
      ),
    );

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'ordered',
        'never more sessions than before',
        count,
        Math.min(count, expected.asBefore.ordered.length),
      ) ??
      differs(
        'graded',
        'never a later grade than before',
        isListOf(gradedAt) ? later : gradedAt,
        [],
      ) ??
      differs(
        'graded',
        'no answer waits for another one that cannot be read',
        gradedAt,
        expected.graded,
      ) ??
      differs(
        'stands',
        'each answer has the grade that one of its own sessions gave',
        seen(observations, 'stands'),
        expected.stands,
      ) ??
      differs(
        'ordered',
        'no session is ordered while a grade is there',
        ordered,
        expected.ordered,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a session nobody ordered before',
      law: 'never more sessions than before',
      history: { enumerated: 0 },
      corrupt: saying('ordered', ['one']),
    },
    {
      name: 'nobody saw when it was graded',
      law: 'never a later grade than before',
      history: { enumerated: 0 },
      corrupt: saying('graded', 'never'),
    },
    {
      name: 'an answer is graded too early',
      law: 'no answer waits for another one that cannot be read',
      history: { enumerated: 0 },
      corrupt: saying('graded', [[true, true]]),
    },
    {
      name: 'a grade from nowhere',
      law: 'each answer has the grade that one of its own sessions gave',
      history: { enumerated: 0 },
      corrupt: saying('stands', [{ grading: 'graded', feedback: 'Yes.' }]),
    },
    {
      name: 'an order is forgotten',
      law: 'no session is ordered while a grade is there',
      history: { enumerated: 0 },
      corrupt: saying('ordered', null),
    },
  ],
});
