// Juno has a question of a task first, and its run fails. May it try once more before people get the question?
//
//   Spotlight hears at 9:59 that it failed                     // → Juno is asked once more
//   it fails at 10:00, or a moment later                      // → once more; not any more: 5 minutes are too short
//   the second run answers                                    // → answered, as if nothing had failed
//   the second run fails too                                  // → people get it: its run failed. No third try
//   it pushed, or nobody knows how a tool call ended          // → people get it
//   maya stopped it, or it ended without a word               // → people get it
//   the usage limit, or a rejected credential                 // → people get it: the next run would fail too
//   juno is paused, at its ceiling or gone by now             // → people get it: its run failed
//   juno is close to its ceiling                              // → once more: that part is kept for questions
//   maya answered, or milo took the task over                 // → nothing
//   the news of its end comes twice, or again much later      // → one second try
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { MINUTE } from './agent-work-in-memory';
import { noting, saying, seen } from './histories';
import {
  ANSWERS,
  DID,
  type Did,
  type End,
  ENDS,
  LAST_CHANCE,
  MEANWHILE,
  type Meanwhile,
  Questions,
} from './questions-in-memory';

const OVER = 15 * MINUTE;

// ---- What the rule says ----

const isFailing = (end: End): end is keyof typeof ENDS => end in ENDS;

const FAILS = Object.keys(ENDS).filter(
  (each): each is keyof typeof ENDS => each in ENDS,
);

const LOSES_SESSION: readonly End[] = [
  'it fails, and loses its session',
  'its runners are lost',
  'no runner comes',
];

const HEARD = [
  'once',
  'twice',
  'again while the second run works',
  'again after the 15 minutes, while the second run works',
  'again after all is over',
] as const;

const NO_TURN = [
  'juno is paused before its turn',
  'maya lowers its ceiling before its turn',
  'maya answers before its turn',
  'maya answers while it is asked for',
] as const;

type Second = End | (typeof NO_TURN)[number];

const isRunOf = (second: Second): second is End =>
  !NO_TURN.some((each) => each === second);

const SECONDS: readonly Second[] = [...FAILS, ...ANSWERS, ...NO_TURN];

interface History {
  readonly place: (typeof PLACES)[number];
  readonly end: End;
  readonly did: Did;
  // Since the task asked.
  readonly at: number;
  readonly meanwhile: Meanwhile;
  readonly heard: (typeof HEARD)[number];
  readonly second: Second;
}

// Where the runs for the question are.
const PLACES = ['in its main chat', 'in threads of their own'] as const;

// Spotlight stops a run only after 10 minutes.
const secondRunTakes = (second: Second): number =>
  second === 'Spotlight stops it, as it takes too long'
    ? 10 * MINUTE
    : 2 * MINUTE;

const heardAt = ({ at, meanwhile }: History): number =>
  meanwhile === 'the news takes 5 minutes' ? at + 5 * MINUTE : at;

// What it did for ada is given back when its session is gone, and waits for the next run.
const leftSomething = ({ did, end }: History): boolean =>
  did === 'it made a tool call that nobody heard the end of' ||
  did === 'it pushed' ||
  (did === 'it took up what ada wrote' && !LOSES_SESSION.includes(end));

const isAskedAgain = (history: History): boolean =>
  isFailing(history.end) &&
  ENDS[history.end].again &&
  !leftSomething(history) &&
  heardAt(history) <= LAST_CHANCE &&
  ['nothing happens', 'juno comes close to its ceiling'].includes(
    history.meanwhile === 'the news takes 5 minutes'
      ? 'nothing happens'
      : history.meanwhile,
  );

interface Expected {
  // How often the question woke juno.
  readonly asked: number;
  // How many of its runs count against its ceiling.
  readonly charged: number;
  // Every time that juno left the question to people.
  readonly left: readonly { readonly why: string; readonly at: number }[];
  readonly isWith: 'juno' | 'milo' | 'nobody';
}

const TAKEN: readonly Meanwhile[] = [
  'maya answers',
  'milo takes the task over',
  'maya answers, and the task asks something else',
];

const expectedOf = (history: History): Expected => {
  const { end, second, meanwhile } = history;

  // How a run ends that has the question, and what becomes of it then.
  const after = (
    asked: number,
    charged: number,
    how: End,
    at: number,
  ): Expected => {
    if (how === 'it answers' && at < OVER) {
      return { asked, charged, left: [], isWith: 'nobody' };
    }

    const why = isFailing(how) ? ENDS[how].why : 'passed-on';

    return {
      asked,
      charged,
      left: [{ why: at >= OVER ? 'too-late' : why, at }],
      isWith: 'nobody',
    };
  };

  if (!isFailing(end)) {
    // It said so before anything else happened. The new question of the task wakes it too.
    return after(1, 1, end, history.at);
  }

  if (TAKEN.includes(meanwhile)) {
    const asksMore =
      meanwhile === 'maya answers, and the task asks something else';

    return {
      asked: asksMore ? 2 : 1,
      charged: asksMore ? 2 : 1,
      left: [],
      isWith: asksMore
        ? 'juno'
        : meanwhile === 'milo takes the task over'
          ? 'milo'
          : 'nobody',
    };
  }

  if (!isAskedAgain(history)) {
    return after(1, 1, end, heardAt(history));
  }

  if (!isRunOf(second)) {
    if (second.startsWith('maya answers')) {
      return { asked: 2, charged: 1, left: [], isWith: 'nobody' };
    }

    // It got no second run, so its first one is why.
    return {
      asked: 2,
      charged: 1,
      left: [{ why: 'run-failed', at: heardAt(history) }],
      isWith: 'nobody',
    };
  }

  if (
    history.heard === 'again after the 15 minutes, while the second run works'
  ) {
    return after(2, 2, second, OVER + MINUTE);
  }

  return after(2, 2, second, heardAt(history) + secondRunTakes(second));
};

// ---- Every history ----

const TIMES = [0, LAST_CHANCE - 1, LAST_CHANCE, LAST_CHANCE + 1, OVER] as const;

const canEndAt = (end: End, at: number): boolean =>
  end !== 'Spotlight stops it, as it takes too long' || at >= LAST_CHANCE;

const FIRSTS: readonly Omit<History, 'second' | 'place'>[] = [
  ...FAILS,
  ...ANSWERS,
].flatMap((end) =>
  DID.flatMap((did) =>
    TIMES.filter((at) => canEndAt(end, at)).flatMap((at) =>
      MEANWHILE.filter(
        (each) => isFailing(end) || each === 'nothing happens',
      ).flatMap((meanwhile) =>
        HEARD.map((heard) => ({ end, did, at, meanwhile, heard })),
      ),
    ),
  ),
);

// Where nothing may follow, a second run would show, whatever it did.
const HISTORIES: readonly History[] = PLACES.flatMap((place) =>
  FIRSTS.flatMap((first) =>
    (isAskedAgain({ ...first, place, second: 'it answers' })
      ? SECONDS
      : (['it answers'] as const)
    ).map((second) => ({ ...first, place, second })),
  ),
);

// ---- Work and Agents ----

class Trying extends Questions {
  async goes({
    end,
    did,
    at,
    meanwhile,
    heard,
    second,
  }: History): Promise<void> {
    await this.settles();

    if (second === 'maya answers while it is asked for') {
      this.whileItIsAsked = async (key) => {
        if (key.endsWith(':2')) {
          this.whileItIsAsked = async () => {};
          await this.happens('maya answers');
          await this.hearsOfTask();
        }
      };
    }

    this.passes(at);
    await this.does(did);
    await this.ends(
      end,
      async () => {
        await this.happens(meanwhile);

        if (second === 'maya lowers its ceiling before its turn') {
          this.spends(meanwhile === 'juno comes close to its ceiling' ? 17 : 5);
          await this.agents.delivered();
        }
      },
      heard === 'twice' ? 2 : 1,
      async () => {
        if (second === 'juno is paused before its turn') {
          this.agents.pauses();
        } else if (second === 'maya lowers its ceiling before its turn') {
          this.agents.capsAt(3);
        } else if (second === 'maya answers before its turn') {
          await this.happens('maya answers');
        }
      },
    );

    // What ada wrote goes first, and the question waits behind it.
    if (this.isAskedAgain && this.chat.currentRunId && !this.isTryingAgain) {
      await this.ends('it ends without a word');
    }

    if (heard === 'again while the second run works') {
      this.passes(MINUTE);
      await this.hearsAgain();
    }

    if (heard === 'again after the 15 minutes, while the second run works') {
      if (isRunOf(second) && this.isTryingAgain) {
        this.passes(OVER - this.sinceStart);
        await this.hearsAgain();
        this.passes(MINUTE);
        await this.ends(second);
      } else {
        await this.hearsAgain();
      }
    } else if (isRunOf(second) && this.isTryingAgain) {
      this.passes(
        secondRunTakes(second) -
          (heard === 'again while the second run works' ? MINUTE : 0),
      );
      await this.ends(second);
    }

    if (heard === 'again after all is over') {
      await this.hearsAgain();
    }
  }
}

const RULE = 'one second try, and people get the question when none may follow';
const TOLD = 'only the second run hears that the first one failed';

const OPEN = 'no thread stays open for nothing';

oracleProperty({
  id: 'work-second-tries',
  law: {
    statement:
      'When the run of an agent fails on a question that the agent still has, and the run left nothing behind, the agent is asked once more, if 5 minutes or more are left when Spotlight hears of it. It is never asked a third time, also when the news of the end comes again. It is not asked again after a run that a person stopped or asked to stop, that took too long, that ended without an answer, or that could not be ordered, nor after a failure that a person must fix first or that nobody explained. While the agent is paused, at its ceiling or gone it is not asked again. Close to its ceiling it is, since that part is kept for questions. Each run is charged once, and none that did not start. The question does not wait longer for people: its 15 minutes count from when the task asked. Only the end of the last run says why people got it. A second try that got no run changes nothing about that: its first run failed. The second run is told that the first one failed.',
    authority:
      "The owner's plan for reliable agents, part 7, of 2026-12-29: if a run of a question fails, 5 minutes or more are left and the run left nothing behind, the agent is asked once more. Otherwise people get it at once.",
    limits:
      'One question of one agent, whose runs are in its main chat or each in a thread of its own. What counts as left behind is in work-run-left-behind. A run that gives way to a person and gets another one is in work-questions-left; what the one before it did does not count. How Runs repeats a run by itself after a lost runner is in its own oracles. That the second try waits its turn like any other wake-up is in agent-wake-ups.',
  },
  owns: [
    'src/contexts/work/application/services/second-tries.service.ts#SecondTries.failedAt',
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.wakeUpOver',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.allowsSecondTry',
  ],
  histories: HISTORIES,
  label: ({ place, end, did, at, meanwhile, heard, second }) =>
    `${place}: ${end} after ${at} ms, did: ${did}; ${meanwhile}; heard ${heard}; then ${second}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const trying = new Trying(history.place === 'in threads of their own');

    await trying.goes(history);

    observe('result', {
      asked: trying.asked,
      charged: trying.charged,
      left: trying.left,
      isWith: trying.isWith,
    });
    observe('told', trying.isAskedAgain);
    observe('open', trying.openForNothing);
  }),
  check: (history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('result', RULE, seen(observations, 'result'), expected) ??
    differs('told', TOLD, seen(observations, 'told'), isAskedAgain(history)) ??
    differs('open', OPEN, seen(observations, 'open'), 0) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it is asked a third time',
      law: RULE,
      history: { enumerated: 0 },
      corrupt: saying('result', {
        asked: 3,
        charged: 3,
        left: [],
        isWith: 'juno',
      }),
    },
    {
      name: 'nobody tells the second run',
      law: TOLD,
      history: { enumerated: 0 },
      corrupt: saying('told', 'nothing'),
    },
  ],
});
