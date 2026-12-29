// Juno's months: what wakes it, what its runs cost, and what its ceiling is meanwhile.
import type { AgentSpendingDto } from '@agents/application/dto/agent-activity.dto';
import type { CeilingReached } from '@agents/domain/events/ceiling-reached.event';
import type { RestBegan } from '@agents/domain/events/rest-began.event';
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';

import { AgentWork, JUNO, MINUTE } from './agent-work-in-memory';

/** In cents, as a model must not round. Null: nobody knows the price. */
const ENDS = {
  'a run ends at $0.20': 20,
  'a run ends at $1.20': 120,
  'a run ends without a price': null,
} as const;

type End = keyof typeof ENDS;

const ENDINGS = Object.keys(ENDS).filter((each): each is End => each in ENDS);

export const MONEY_STEPS = [
  'something wakes it',
  'a task asks it',
  'a person tags it',
  'a chat is summarized',
  ...ENDINGS,
  'a run ends that never began',
  'its ceiling is $1',
  'its ceiling is $3',
  'a month begins',
] as const;

export type MoneyStep = (typeof MONEY_STEPS)[number];

const RESERVED = 50;

const isEnd = (step: MoneyStep): step is End => step in ENDS;

// ---- What must become of it ----

interface OpenRun {
  readonly of: 'a wake-up' | 'a chat';
  /** The month that it was charged to. Null: it answers a person, so nobody counts it. */
  readonly month: number | null;
}

interface Month {
  readonly spent: number;
  readonly estimated: boolean;
}

interface Juno {
  readonly ceiling: number;
  readonly month: number;
  readonly months: readonly Month[];
  readonly open: readonly OpenRun[];
  readonly waiting: {
    readonly own: boolean;
    readonly question: boolean;
    readonly person: boolean;
  } | null;
  /** Resting: only for what nobody waits for. Stopped: for questions of tasks too. */
  readonly holds: 'nothing' | 'its own work' | 'questions too';
  /** The ceilings that the team heard of this month, and those that it heard were close. */
  readonly heard: readonly number[];
  readonly warned: readonly number[];
  readonly said: readonly string[];
  /** What it may have spent this month at most, since it last started something by itself. */
  readonly most: number | null;
}

const EMPTY: Month = { spent: 0, estimated: false };

const say = (juno: Juno, what: string): Juno => ({
  ...juno,
  said: [...juno.said, what],
});

const spentNow = (juno: Juno): number => juno.months[juno.month]?.spent ?? 0;

const reservedIn = (juno: Juno, month: number): number =>
  juno.open.filter((each) => each.month === month).length * RESERVED;

// A fifth of the ceiling is kept for questions of tasks, and $0.50 at least.
const forOwnWork = ({ ceiling }: Juno): number =>
  ceiling - Math.max(ceiling / 5, RESERVED);

const holdsAt = (juno: Juno): Juno['holds'] => {
  const next = spentNow(juno) + RESERVED;

  return next > juno.ceiling
    ? 'questions too'
    : next > forOwnWork(juno)
      ? 'its own work'
      : 'nothing';
};

const OVER = {
  nothing: null,
  'its own work': 'rests no more',
  'questions too': 'goes on',
} as const;

const held = (juno: Juno, holds: Juno['holds']): Juno => {
  const over = juno.holds === holds ? null : OVER[juno.holds];

  return { ...(over === null ? juno : say(juno, over)), holds };
};

const weighed = (before: Juno): Juno => {
  const juno = held(before, holdsAt(before));
  const { ceiling } = juno;

  if (juno.holds === 'questions too' && !juno.heard.includes(ceiling)) {
    return say(
      { ...juno, heard: [...juno.heard, ceiling] },
      `reached $${ceiling / 100}`,
    );
  }

  return juno.holds === 'its own work' && !juno.warned.includes(ceiling)
    ? say(
        { ...juno, warned: [...juno.warned, ceiling] },
        `rests near $${ceiling / 100}`,
      )
    : juno;
};

const begun = (
  juno: Juno,
  own: boolean,
  how: 'answers' | 'answers a task' | 'starts by itself',
  room: number,
): Juno =>
  say(
    {
      ...juno,
      waiting: null,
      // It had room for itself and for all that was open, at $0.50 each.
      most:
        how === 'answers'
          ? juno.most
          : room - reservedIn(juno, juno.month) - RESERVED,
      open: [...juno.open, { of: 'a wake-up', month: own ? juno.month : null }],
    },
    how,
  );

const looked = (juno: Juno): Juno => {
  const { waiting } = juno;

  if (!waiting || juno.open.some((each) => each.of === 'a wake-up')) {
    return juno;
  }

  if (waiting.person) {
    return begun(juno, waiting.own || waiting.question, 'answers', 0);
  }

  // What shares a wake-up with a question goes with it.
  const room = waiting.question ? juno.ceiling : forOwnWork(juno);

  if (spentNow(juno) + RESERVED > room) {
    return say(weighed({ ...juno, waiting: null }), 'refused');
  }

  return spentNow(juno) + reservedIn(juno, juno.month) + RESERVED > room
    ? juno
    : begun(
        juno,
        true,
        waiting.question ? 'answers a task' : 'starts by itself',
        room,
      );
};

const charged = (juno: Juno, month: number, cents: number | null): Juno => {
  const before = juno.months[month] ?? EMPTY;
  const months = juno.months.map((each, at) =>
    at === month
      ? {
          spent: before.spent + (cents ?? RESERVED),
          estimated: before.estimated || cents === null,
        }
      : each,
  );

  return month === juno.month
    ? weighed({
        ...juno,
        months,
        most: juno.most === null ? null : juno.most + (cents ?? RESERVED),
      })
    : { ...juno, months };
};

const NOBODY = { own: false, question: false, person: false };

// What joins one that waits brings it here again only when less holds that one back from then.
const wokenBy = (juno: Juno, by: keyof typeof NOBODY): Juno => {
  const before = juno.waiting;
  const joined = { ...juno, waiting: { ...(before ?? NOBODY), [by]: true } };
  const isHeldAsBefore =
    before !== null && (by === 'own' || before[by] || before.person);

  return isHeldAsBefore ? joined : looked(joined);
};

const after = (juno: Juno, step: MoneyStep): Juno => {
  if (isEnd(step) || step === 'a run ends that never began') {
    const run = firstOf(juno.open);

    if (!run) {
      return juno;
    }

    const left = { ...juno, open: juno.open.slice(1) };

    return looked(
      isEnd(step) && run.month !== null
        ? charged(left, run.month, ENDS[step])
        : left,
    );
  }

  switch (step) {
    case 'its ceiling is $1':
      return weighed({ ...juno, ceiling: 100 });
    case 'its ceiling is $3':
      return weighed({ ...juno, ceiling: 300 });
    case 'something wakes it':
      return juno.holds === 'nothing'
        ? wokenBy(juno, 'own')
        : say(juno, 'not woken');
    case 'a task asks it':
      return juno.holds === 'questions too'
        ? say(juno, 'not woken')
        : wokenBy(juno, 'question');
    case 'a person tags it':
      return wokenBy(juno, 'person');
    case 'a chat is summarized':
      return {
        ...juno,
        open: [...juno.open, { of: 'a chat', month: juno.month }],
      };
    case 'a month begins': {
      const turned = {
        ...juno,
        month: juno.month + 1,
        months: [...juno.months, EMPTY],
        heard: [],
        warned: [],
        most: null,
      };

      return held(turned, 'nothing');
    }
  }
};

export interface Money {
  readonly said: readonly string[];
  /** What its page says. Null: the page does not show, or says both. */
  readonly holds: Juno['holds'] | null;
  /** For each month: what it spent, what is reserved, and whether a part of it is an estimate. In cents. */
  readonly months: readonly (readonly [number, number, boolean])[];
}

export const moneyOf = (
  steps: readonly MoneyStep[],
): { readonly money: Money; readonly most: number | null } => {
  const juno = steps.reduce(after, {
    ceiling: 200,
    month: 0,
    months: [EMPTY],
    open: [],
    waiting: null,
    holds: 'nothing',
    heard: [],
    warned: [],
    said: [],
    most: null,
  });

  return {
    money: {
      said: juno.said,
      holds: juno.holds,
      months: juno.months.map(
        (each, at) =>
          [each.spent, reservedIn(juno, at), each.estimated] as const,
      ),
    },
    most: juno.most,
  };
};

// ---- What becomes of it ----

const MAIN = { kind: 'main' } as const;

const cents = (dollars: number): number => Math.round(dollars * 100);

const monthAt = (at: number): Date => new Date(Date.UTC(2027, 10 + at, 3));

const keyOf = (month: Date): string => month.toISOString().slice(0, 7);

// As its page says it.
const heldOn = (page: AgentSpendingDto | null): Money['holds'] | null =>
  page === null || (page.atCeiling && page.resting)
    ? null
    : page.atCeiling
      ? 'questions too'
      : page.resting
        ? 'its own work'
        : 'nothing';

const WORDS: Partial<Record<string, (event: DomainEvent) => string>> = {
  'agent-spend.ceiling-reached': (event) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    `reached $${(event as CeilingReached).ceiling}`,
  'agent-spend.ceiling-lifted': () => 'goes on',
  'agent-spend.rest-began': (event) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    `rests near $${(event as RestBegan).ceiling}`,
  'agent-spend.rest-ended': () => 'rests no more',
  'wake-up.refused': () => 'refused',
  'wake-up.admitted': (event) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const kinds = (event as WakeUpAdmitted).causes.map((each) => each.kind);

    return kinds.includes('task-tagged')
      ? 'answers'
      : kinds.includes('task-asked')
        ? 'answers a task'
        : 'starts by itself';
  },
};

const CAUSES = {
  'something wakes it': 'task-ended',
  'a task asks it': 'task-asked',
  'a person tags it': 'task-tagged',
} as const;

export const lived = async (steps: readonly MoneyStep[]): Promise<Money> => {
  const work = new AgentWork(monthAt(0), 2);
  const said: string[] = [];
  const runs: { id: string; wakeUp: boolean; open: boolean }[] = [];
  let heard = 0;
  let month = 0;

  // Work starts a run for each wake-up that may go.
  const settled = async (): Promise<void> => {
    for (;;) {
      await work.delivered();

      const news = work.told.slice(heard);

      heard = work.told.length;

      if (news.length === 0) {
        return;
      }

      for (const event of news) {
        const words = WORDS[event.kind]?.(event);

        if (words !== undefined) {
          said.push(words);
        }

        if (event.kind === 'wake-up.admitted') {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          const { wakeUpId } = event as WakeUpAdmitted;
          const id = `run_${runs.length + 1}`;

          runs.push({ id, wakeUp: true, open: true });
          work.runIs(id, { started: true, ended: false });
          await work.starts(wakeUpId.value, id);
        }
      }
    }
  };

  const ended = async (step: MoneyStep): Promise<void> => {
    const run = runs.find((each) => each.open);

    if (!run) {
      return;
    }

    const price = isEnd(step) ? ENDS[step] : 0;

    run.open = false;
    work.runIs(run.id, { started: isEnd(step), ended: true });
    work.costs(run.id, {
      harness: price === null ? null : { amount: price / 100, currency: 'USD' },
      metered: { calls: 0, cost: null },
    });
    await settled();

    if (run.wakeUp) {
      await work.ends(run.id);
    }
  };

  for (const [at, step] of steps.entries()) {
    work.now = new Date(work.now.getTime() + MINUTE);

    if (isEnd(step) || step === 'a run ends that never began') {
      await ended(step);
    } else {
      switch (step) {
        case 'its ceiling is $1':
          work.capsAt(1);
          break;
        case 'its ceiling is $3':
          work.capsAt(3);
          break;
        case 'something wakes it':
        case 'a task asks it':
        case 'a person tags it': {
          const answer = await work.wakes({
            agentId: JUNO,
            place: MAIN,
            cause: {
              kind: CAUSES[step],
              key: `cause_${at}`,
              subject: 'Fix the build',
              instruction: null,
            },
          });

          if (answer !== 'waiting') {
            said.push('not woken');
          }
          break;
        }
        case 'a chat is summarized': {
          const id = `run_${runs.length + 1}`;

          runs.push({ id, wakeUp: false, open: true });
          work.runIs(id, { started: true, ended: false });
          await work.summarizes(id);
          break;
        }
        case 'a month begins':
          month += 1;
          work.now = monthAt(month);
          await work.looksAfter();
      }
    }

    await settled();
  }

  const spends = Array.from({ length: month + 1 }, (_, at) =>
    work.spends.find((each) => each.month.value === keyOf(monthAt(at))),
  );

  const page = await work.spending();

  return {
    said,
    holds: heldOn(page),
    months: spends.map((each) => [
      cents(each?.spent ?? 0),
      cents(
        (each?.charges ?? [])
          .filter(({ state }) => state === 'reserved')
          .reduce((sum, { dollars }) => sum + dollars, 0),
      ),
      each?.estimated ?? false,
    ]),
  };
};
