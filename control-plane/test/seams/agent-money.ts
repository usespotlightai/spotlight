// Juno's months: what wakes it, what its runs cost, and what its ceiling is meanwhile.
import type { CeilingReached } from '@agents/domain/events/ceiling-reached.event';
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
  readonly waiting: { readonly own: boolean; readonly person: boolean } | null;
  readonly stopped: boolean;
  /** The ceilings that the team heard of this month. */
  readonly heard: readonly number[];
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

const weighed = (juno: Juno): Juno => {
  const over = spentNow(juno) + RESERVED > juno.ceiling;

  if (!over) {
    return juno.stopped ? say({ ...juno, stopped: false }, 'goes on') : juno;
  }

  return juno.heard.includes(juno.ceiling)
    ? { ...juno, stopped: true }
    : say(
        {
          ...juno,
          stopped: true,
          heard: [...juno.heard, juno.ceiling],
        },
        `reached $${juno.ceiling / 100}`,
      );
};

const begun = (
  juno: Juno,
  own: boolean,
  how: 'answers' | 'starts by itself',
): Juno =>
  say(
    {
      ...juno,
      waiting: null,
      // It had room for itself and for all that was open, at $0.50 each.
      most:
        how === 'answers'
          ? juno.most
          : juno.ceiling - reservedIn(juno, juno.month) - RESERVED,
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
    return begun(juno, waiting.own, 'answers');
  }

  if (spentNow(juno) + RESERVED > juno.ceiling) {
    return say(weighed({ ...juno, waiting: null }), 'refused');
  }

  return spentNow(juno) + reservedIn(juno, juno.month) + RESERVED > juno.ceiling
    ? juno
    : begun(juno, true, 'starts by itself');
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
      return juno.stopped
        ? say(juno, 'not woken')
        : looked({
            ...juno,
            waiting: { own: true, person: juno.waiting?.person ?? false },
          });
    case 'a person tags it':
      return looked({
        ...juno,
        waiting: { own: juno.waiting?.own ?? false, person: true },
      });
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
        most: null,
      };

      return juno.stopped
        ? say({ ...turned, stopped: false }, 'goes on')
        : turned;
    }
  }
};

export interface Money {
  readonly said: readonly string[];
  readonly stopped: boolean;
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
    stopped: false,
    heard: [],
    said: [],
    most: null,
  });

  return {
    money: {
      said: juno.said,
      stopped: juno.stopped,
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

const WORDS: Partial<Record<string, (event: DomainEvent) => string>> = {
  'agent-spend.ceiling-reached': (event) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    `reached $${(event as CeilingReached).ceiling}`,
  'agent-spend.ceiling-lifted': () => 'goes on',
  'wake-up.refused': () => 'refused',
  'wake-up.admitted': (event) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    (event as WakeUpAdmitted).causes.some((each) => each.isByPerson)
      ? 'answers'
      : 'starts by itself',
};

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
        case 'a person tags it': {
          const answer = await work.wakes({
            agentId: JUNO,
            place: MAIN,
            cause: {
              kind: step === 'a person tags it' ? 'task-tagged' : 'task-ended',
              key: `cause_${at}`,
              subject: 'Fix the build',
              instruction: null,
            },
          });

          if (answer === 'refused') {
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

  return {
    said,
    stopped: spends[month]?.stopped ?? false,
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
