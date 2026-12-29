// What wakes Juno, and what becomes of each wake-up. The model and the driver of the oracles of its wake-ups.
import type { RequestedWakeUp } from '@agents/application/ports/wake-ups.port';
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import type { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import type { WakeUpRefused } from '@agents/domain/events/wake-up-refused.event';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';

import { AgentWork, HOUR, JUNO, MINUTE } from './agent-work-in-memory';

/** What wakes it: each name is one occurrence, however often somebody says it. */
const OCCURRENCES = {
  'task 1 ends': { place: 'main', by: 'itself' },
  'task 2 ends': { place: 'main', by: 'itself' },
  'its plan in a private chat comes due': { place: 'private', by: 'itself' },
  'a task completes': { place: 'main', by: 'a look back' },
  'another task completes': { place: 'main', by: 'a look back' },
  'a task asks it': { place: 'main', by: 'a question' },
  'a task from a private chat asks it': { place: 'private', by: 'a question' },
  'a task from a thread asks it': { place: 'thread', by: 'a question' },
  'a task asks it aside': { place: 'question 1', by: 'a question' },
  'another task asks it aside': { place: 'question 2', by: 'a question' },
  'a person tags it': { place: 'main', by: 'a person' },
  'a person tags it in a private chat': { place: 'private', by: 'a person' },
} as const;

/** Each question that a task asks aside has a place of its own. */
const PLACES = {
  main: { kind: 'main' },
  private: { kind: 'private', chatId: 'chat_1', personId: 'user_1' },
  thread: { kind: 'thread', chatId: 'chat_2' },
  'question 1': { kind: 'question', question: '1' },
  'question 2': { kind: 'question', question: '2' },
} as const;

export type Occurrence = keyof typeof OCCURRENCES;

export const isOccurrence = (step: TurnStep): step is Occurrence =>
  step in OCCURRENCES;

/** The agent need not answer the question any more: it has its answer, or somebody else has it. */
const CLOSINGS: Partial<Record<string, Occurrence>> = {
  'the question of a task is closed': 'a task asks it',
  'the question of a task from a private chat is closed':
    'a task from a private chat asks it',
  'the question that was asked aside is closed': 'a task asks it aside',
};

export const closedBy = (step: string): Occurrence | null =>
  CLOSINGS[step] ?? null;

export const TURN_STEPS = [
  'task 1 ends',
  'task 2 ends',
  'its plan in a private chat comes due',
  'a task completes',
  'another task completes',
  'a task asks it',
  'a task from a private chat asks it',
  'a task from a thread asks it',
  'a task asks it aside',
  'another task asks it aside',
  'a person tags it',
  'a person tags it in a private chat',
  'the question of a task is closed',
  'the question of a task from a private chat is closed',
  'the question that was asked aside is closed',
  'its run ends',
  'its run ends unheard, and hours pass',
  'its chat is gone',
  'somebody pauses it',
  'somebody resumes it',
  'somebody renames it',
  'somebody deletes it',
] as const;

export type TurnStep = (typeof TURN_STEPS)[number];

// ---- What must become of it ----

interface Waking {
  readonly place: keyof typeof PLACES;
  readonly causes: readonly Occurrence[];
}

export const CLOSED = 'cancelled as its question is closed';

interface Juno {
  readonly paused: boolean;
  readonly gone: boolean;
  readonly waiting: readonly Waking[];
  readonly working: Waking | null;
  /** What it was woken for, and whether it was refused. */
  readonly known: Readonly<Partial<Record<Occurrence, 'taken' | 'refused'>>>;
  readonly answers: readonly string[];
  readonly said: readonly string[];
}

export const ASLEEP: Juno = {
  paused: false,
  gone: false,
  waiting: [],
  working: null,
  known: {},
  answers: [],
  said: [],
};

const saying = (
  juno: Juno,
  what: string,
  wakings: readonly Waking[],
): Juno => ({
  ...juno,
  said: [
    ...juno.said,
    ...wakings.map(
      ({ place, causes }) => `${what} in ${place}: ${causes.join(' + ')}`,
    ),
  ],
});

// Who waits for it: a person before a task that asks, and that before nobody. A look at what completed tasks left behind can
// wait longest.
const TURN_OF = {
  'a person': 0,
  'a question': 1,
  itself: 2,
  'a look back': 3,
} as const;

const turnOf = ({ causes }: Waking): number =>
  Math.min(...causes.map((each) => TURN_OF[OCCURRENCES[each].by]));

const forAPerson = (waking: Waking): boolean =>
  turnOf(waking) === TURN_OF['a person'];

// Those that wait are in the order in which they came.
const nextIn = (waiting: readonly Waking[]): Waking | null =>
  waiting.reduce<Waking | null>(
    (first, each) => (first && turnOf(first) <= turnOf(each) ? first : each),
    null,
  );

const looked = (juno: Juno): Juno => {
  const next = nextIn(juno.waiting);

  if (juno.working || !next) {
    return juno;
  }

  const left = {
    ...juno,
    waiting: juno.waiting.filter((each) => each !== next),
  };

  return juno.paused && !forAPerson(next)
    ? looked(
        saying(
          {
            ...left,
            known: {
              ...left.known,
              ...Object.fromEntries(
                next.causes.map((each) => [each, 'refused']),
              ),
            },
          },
          'refused as paused',
          [next],
        ),
      )
    : saying({ ...left, working: next }, 'goes', [next]);
};

const woken = (juno: Juno, by: Occurrence): Juno => {
  const answered = (answer: string): Juno => ({
    ...juno,
    answers: [...juno.answers, answer],
  });
  const before = juno.known[by];
  const { place, by: whom } = OCCURRENCES[by];

  if (before) {
    // Nobody kept why it was refused before.
    return answered(before === 'refused' ? 'refused' : 'waiting');
  }

  if (juno.gone) {
    return answered('refused as gone');
  }

  if (juno.paused && whom !== 'a person' && whom !== 'a look back') {
    return answered('refused as paused');
  }

  // A look back may only read and propose, so it shares a run with no other work.
  const there = juno.waiting.find(
    (each) =>
      each.place === place &&
      each.causes.every(
        (cause) =>
          (OCCURRENCES[cause].by === 'a look back') ===
          (whom === 'a look back'),
      ),
  );

  return looked({
    ...answered('waiting'),
    known: { ...juno.known, [by]: 'taken' },
    waiting: there
      ? juno.waiting.map((each) =>
          each === there ? { ...each, causes: [...each.causes, by] } : each,
        )
      : [...juno.waiting, { place, causes: [by] }],
  });
};

const over = (juno: Juno, how: string): Juno =>
  juno.working
    ? looked(saying({ ...juno, working: null }, how, [juno.working]))
    : juno;

// It wakes the agent no more, unless the agent works on it already. What else waits there still does. The same question can
// come again then.
const closed = (juno: Juno, question: Occurrence): Juno => {
  const waking = juno.waiting.find((each) => each.causes.includes(question));

  if (!waking) {
    return juno;
  }

  const causes = waking.causes.filter((each) => each !== question);
  const known = { ...juno.known };

  delete known[question];

  return causes.length > 0
    ? {
        ...juno,
        known,
        waiting: juno.waiting.map((each) =>
          each === waking ? { ...each, causes } : each,
        ),
      }
    : saying(
        {
          ...juno,
          known,
          waiting: juno.waiting.filter((each) => each !== waking),
        },
        CLOSED,
        [waking],
      );
};

export const afterTurn = (juno: Juno, step: TurnStep): Juno => {
  if (isOccurrence(step)) {
    return woken(juno, step);
  }

  const question = closedBy(step);

  if (question) {
    return closed(juno, question);
  }

  switch (step) {
    case 'the question of a task is closed':
    case 'the question of a task from a private chat is closed':
    case 'the question that was asked aside is closed':
      return juno;
    case 'its run ends':
      return over(juno, 'ended');
    case 'its run ends unheard, and hours pass':
      return over(juno, 'lapsed');
    case 'its chat is gone':
      return over(juno, 'cancelled as its chat is gone');
    case 'somebody pauses it':
      return { ...juno, paused: true };
    case 'somebody resumes it':
      return { ...juno, paused: false };
    case 'somebody renames it':
      return juno;
    case 'somebody deletes it':
      return {
        ...saying(
          juno,
          'cancelled as it is gone',
          juno.working ? [juno.working, ...juno.waiting] : juno.waiting,
        ),
        gone: true,
        waiting: [],
        working: null,
        known: {},
      };
  }
};

export interface Turns {
  /** What each that woke it was told. */
  readonly answers: readonly string[];
  readonly said: readonly string[];
  readonly working: boolean;
  readonly waiting: number;
  /** In cents. */
  readonly reserved: number;
}

export const turnsOf = (steps: readonly TurnStep[]): Turns => {
  const { answers, said, working, waiting } = steps.reduce(afterTurn, ASLEEP);

  return {
    answers,
    said,
    working: working !== null,
    waiting: waiting.length,
    reserved:
      working &&
      working.causes.some((each) => OCCURRENCES[each].by !== 'a person')
        ? 50
        : 0,
  };
};

// ---- What becomes of it ----

const KINDS = {
  'a person': 'task-tagged',
  'a question': 'task-asked',
  'a look back': 'team-task-ended',
  itself: 'task-ended',
} as const;

const SAID: Partial<Record<string, string>> = {
  'wake-up.admitted': 'goes',
  'wake-up.ended': 'ended',
  'wake-up.lapsed': 'lapsed',
};

const wordsOf = (work: AgentWork): readonly string[] =>
  work.told.flatMap((event) => {
    const refused = event.kind === 'wake-up.refused';
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const { because } = event as WakeUpRefused | WakeUpCancelled;
    const how =
      event.kind === 'wake-up.cancelled'
        ? because === 'agent-gone'
          ? 'cancelled as it is gone'
          : because === 'question-closed'
            ? CLOSED
            : 'cancelled as its chat is gone'
        : refused
          ? `refused as ${because}`
          : SAID[event.kind];

    if (how === undefined) {
      return [];
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const { place, causes } = event as WakeUpAdmitted;

    return [
      `${how} in ${place.kind === 'question' ? `question ${place.reference}` : place.kind}: ${causes.map((each) => each.key).join(' + ')}`,
    ];
  });

const answerOf = (answer: RequestedWakeUp): string =>
  answer === 'waiting'
    ? answer
    : answer.refused === null
      ? 'refused'
      : `refused as ${answer.refused}`;

/** One server, or several of which each dies or repeats itself where a test says so. */
export class Turning {
  readonly work: AgentWork;

  private readonly answers: string[] = [];

  private runs = 0;

  private started = 0;

  constructor(
    private readonly times = 1,
    ceiling = 50,
    /** What each run costs, in dollars. */
    private readonly cost = 0.1,
  ) {
    this.work = new AgentWork(new Date('2027-01-04T12:00:00.000Z'), ceiling);
  }

  /** What happens, without what follows from it. */
  async happens(step: TurnStep): Promise<void> {
    const { work } = this;
    // Another server may start the next one before this one is done.
    const run = this.run;

    work.now = new Date(work.now.getTime() + MINUTE);

    if (isOccurrence(step)) {
      this.answers.push(answerOf(await this.repeated(() => this.wakes(step))));
      return;
    }

    const question = closedBy(step);

    if (question) {
      await this.repeated(() => work.closes(question));
      return;
    }

    switch (step) {
      case 'its run ends':
        await this.repeated(() => work.ends(run));
        this.paid(run);
        return;
      case 'its run ends unheard, and hours pass':
        work.runIs(run, { started: true, ended: true });
        work.now = new Date(work.now.getTime() + 2 * HOUR + MINUTE);
        await this.repeated(() => work.looksAfter());
        // A server that died in its upkeep looks again a minute later.
        work.now = new Date(work.now.getTime() + MINUTE);
        await this.repeated(() => work.looksAfter());
        this.paid(run);
        return;
      case 'its chat is gone': {
        const inFlight = work.wakeUps.find((each) => each.state === 'started');

        if (inFlight) {
          await this.repeated(() => work.drops(inFlight.id.value));
          this.paid(run);
        }
        return;
      }
      case 'somebody pauses it':
        work.pauses();
        return;
      case 'somebody resumes it':
        work.resumes();
        return;
      case 'somebody renames it':
        work.changes({ name: AgentName.of('Ada') });
        return;
      case 'the question of a task is closed':
      case 'the question of a task from a private chat is closed':
      case 'the question that was asked aside is closed':
        return;
      case 'somebody deletes it':
        work.isDeleted();
    }
  }

  /** What follows, until nothing more does. Work starts a run for each wake-up that may go. */
  async comesToRest(): Promise<void> {
    for (;;) {
      await this.work.delivered(this.times);

      const admitted = this.work.told.filter(
        (each) => each.kind === 'wake-up.admitted',
      );

      if (admitted.length === this.started) {
        return;
      }

      for (const event of admitted.slice(this.started)) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const { wakeUpId } = event as WakeUpAdmitted;

        this.started += 1;
        this.runs += 1;
        this.work.runIs(this.run, { started: true, ended: false });
        await this.repeated(() => this.work.starts(wakeUpId.value, this.run));
      }
    }
  }

  get turns(): Turns {
    const { wakeUps, spends } = this.work;

    return {
      answers: this.answers,
      said: wordsOf(this.work),
      working: wakeUps.some(
        (each) => each.state === 'started' || each.state === 'admitted',
      ),
      waiting: wakeUps.filter((each) => each.state === 'waiting').length,
      reserved: spends
        .flatMap((each) => each.charges)
        .filter((each) => each.state === 'reserved')
        .reduce((sum, each) => sum + Math.round(each.dollars * 100), 0),
    };
  }

  private paid(run: string): void {
    this.work.costs(run, {
      harness: { amount: this.cost, currency: 'USD' },
      metered: { calls: 0, cost: null },
    });
  }

  private get run(): string {
    return `run_${this.runs}`;
  }

  private wakes(step: Occurrence) {
    const { place, by } = OCCURRENCES[step];

    return this.work.wakes({
      agentId: JUNO,
      place: PLACES[place],
      cause: {
        kind: KINDS[by],
        key: step,
        subject: step,
        instruction: null,
      },
    });
  }

  private async repeated<Result>(work: () => Promise<Result>): Promise<Result> {
    for (let done = 1; done < this.times; done += 1) {
      await this.work.untilDone(work);
    }

    return this.work.untilDone(work);
  }
}

/** What became of each occurrence, in the order of what was said. */
export const fatesOf = (
  { said }: Turns,
  occurrence: Occurrence,
): readonly string[] =>
  said.flatMap((each) => {
    const [how = '', causes = ''] = each.split(': ');

    return causes.split(' + ').includes(occurrence)
      ? [how.replace(/ in [\w ]+$/, '')]
      : [];
  });
