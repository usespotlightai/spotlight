// Something wakes Juno, and before it goes its room changes: somebody lowers its ceiling, a month begins, or a person goes
// first. A server may die at that moment too. Does Juno start more than it may?
//
//   task 1 ends, a person tags Juno before it goes, somebody lowers its ceiling to $1, the answer ends
//       // → task 1 waits behind the answer, and is refused then, if Juno spent anything. Its $0.50 are free again
//   the same without a lower ceiling    // → task 1 goes. Its own $0.50 are not counted twice
//   there is room for one more, task 2 ends, and a task asks Juno before that goes
//       // → the question goes, with the $0.50 that task 2 had, and task 2 waits
//   task 1 ends in the last minute of January, and February begins before it goes    // → it goes, and counts in February
//   task 1 ends, another server lets it go first, and somebody lowers its ceiling to $1    // → it keeps its $0.50
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  CLOSED,
  fatesOf,
  isOccurrence,
  type Occurrence,
  Turning,
  type TurnStep,
} from './agent-wake-up-turns';
import { ServerDied } from './agent-work-in-memory';
import { noting, saying, seen, sequences } from './histories';

const WAKING = [
  'task 1 ends',
  'task 2 ends',
  'its plan in a private chat comes due',
  'a task completes',
  'a task from a private chat asks it',
  'a task asks it aside',
  'a person tags it in a private chat',
  'the question of a task from a private chat is closed',
  'its run ends',
] as const satisfies readonly TurnStep[];

const CHANGES = [
  'its ceiling is $1',
  'its ceiling is $3',
  'a chat is summarized',
  'the summary costs $0.90',
  'February begins',
] as const;

type Change = (typeof CHANGES)[number];

type Step = (typeof WAKING)[number] | Change;

const STEPS: readonly Step[] = [...WAKING, ...CHANGES];

const isChange = (step: Step): step is Change =>
  CHANGES.some((each) => each === step);

const wakes = (step: Step): step is Step & Occurrence =>
  !isChange(step) && isOccurrence(step);

// It hears of the same, and does all that follows.
const ANOTHER_LOOKS = 'another server looks';

interface History {
  readonly before: readonly Step[];
  readonly first: (typeof WAKING)[number];
  readonly meanwhile: readonly (Step | typeof ANOTHER_LOOKS)[];
  /** What comes in between: another server, or a death of this one, and then the other. */
  readonly after: 'a call' | 'a death';
}

const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 1),
  ...CHANGES.map((each) => ['task 1 ends', each] as const),
  // It spent most of $1, or two open runs reserved all of it.
  ['a chat is summarized', 'the summary costs $0.90'] as const,
  ['a chat is summarized', 'a chat is summarized'] as const,
  // Room for a question of a task, and for nothing else that it does by itself.
  ['its ceiling is $1', 'a chat is summarized'] as const,
  // Two go at once, and what they have reserved leaves room for one more.
  ['a task from a private chat asks it', 'a task asks it aside'] as const,
  // Room for a single one, and nothing in flight.
  ['its ceiling is $1', 'task 1 ends', 'its run ends'] as const,
].flatMap((before) =>
  WAKING.flatMap((first) =>
    [
      ...STEPS.map((each) => [each]),
      ...CHANGES.map((each) => [
        'a person tags it in a private chat' as const,
        each,
      ]),
      ...CHANGES.map((each) => [ANOTHER_LOOKS, each] as const),
      // It gives the money back, as there is no room for a while.
      ['its ceiling is $1', ANOTHER_LOOKS, 'its ceiling is $3'] as const,
      ['February begins', 'a chat is summarized'] as const,
    ].flatMap((meanwhile) =>
      (['a call', 'a death'] as const).map((after) => ({
        before,
        first,
        meanwhile,
        after,
      })),
    ),
  ),
);

// What each run of a wake-up costs is $0.10.
const CEILING = 2;

// In cents. A fifth of the ceiling is kept for questions of tasks, and $0.50 at least.
const roomUnder = (dollars: number, isAsked: boolean): number =>
  isAsked ? dollars * 100 : dollars * 100 - Math.max(dollars * 20, 50);

const FEBRUARY = new Date('2027-02-01T00:00:30.000Z');

const isOpen = ({ state }: WakeUp): boolean =>
  state === 'admitted' || state === 'started';

const placeOf = ({ place }: WakeUp): string => place.key;

const isAsked = (causes: WakeUp['causes']): boolean =>
  causes.some((each) => each.kind === 'task-asked');

const isForAPerson = (each: Occurrence): boolean => each.startsWith('a person');

/** Judges each wake-up in the moment in which it goes, and at rest. */
class Watched {
  readonly juno = new Turning(1, CEILING);

  readonly wrong = new Set<string>();

  private ceiling = CEILING;

  private lowest = CEILING;

  private most = 0;

  private summaries = 0;

  private open: readonly string[] = [];

  /** The month in which each went that nobody asked for. */
  private readonly wentIn = new Map<string, string>();

  /** One that waits for a price is not looked at when its room grows otherwise. */
  private hasGrown = false;

  constructor() {
    this.juno.work.telling = (event) => {
      this.hears(event);
    };
  }

  async happens(step: Step): Promise<void> {
    const { work } = this.juno;

    if (!isChange(step)) {
      await this.juno.happens(step);
      return;
    }

    switch (step) {
      case 'its ceiling is $1':
        return this.capsAt(1);
      case 'its ceiling is $3':
        return this.capsAt(3);
      case 'a chat is summarized':
        return this.summarizes();
      case 'the summary costs $0.90':
        return this.paysSummary();
      case 'February begins':
        this.hasGrown = true;

        if (work.now < FEBRUARY) {
          work.now = FEBRUARY;
        }
        return work.untilDone(() => work.looksAfter());
    }
  }

  // At rest, one waits only behind another that takes its place or its lane, or for the price of an open run. Money is reserved only for what is open.
  rests(): void {
    const { wakeUps, spends } = this.juno.work;
    const waiting = wakeUps.filter((each) => each.state === 'waiting');
    const reserved = spends.flatMap((spend) =>
      spend.charges.filter((each) => each.state === 'reserved'),
    );
    const open = new Set(wakeUps.filter(isOpen).map((each) => each.id.value));

    // One that lapsed before a run began costs nothing.
    const lapsed = new Set(
      wakeUps
        .filter((each) => each.state === 'lapsed')
        .map((each) => each.id.value),
    );
    const isDeleted = (id: string): boolean =>
      !wakeUps.some((each) => each.id.value === id);

    for (const [wakeUpId, month] of this.wentIn) {
      if (
        !lapsed.has(wakeUpId) &&
        !isDeleted(wakeUpId) &&
        !spends.some(
          (spend) =>
            spend.month.value === month &&
            spend.charges.some(({ key }) => key === wakeUpId),
        )
      ) {
        this.wrong.add(
          'one that went is not charged in the month in which it went',
        );
      }
    }

    // No run will come that would give it back.
    const over = wakeUps.filter(
      ({ state, runId }) =>
        state === 'refused' || (state === 'cancelled' && runId === null),
    );

    if (
      over.some((each) => reserved.some(({ key }) => key === each.id.value)) ||
      // Its question was closed, so nothing of it is left.
      reserved.some(
        ({ key }) =>
          key.startsWith('wake') &&
          !wakeUps.some((each) => each.id.value === key),
      )
    ) {
      this.wrong.add('money is reserved for one that is over');
    }

    for (const each of waiting) {
      if (this.isHeldBack(each, waiting)) {
        continue;
      }

      if (
        each.isAnswer ||
        (!this.hasGrown && this.fits(each.id.value, each.causes))
      ) {
        this.wrong.add('one waits, and nothing holds it back');
      }

      if (reserved.some(({ key }) => key === each.id.value)) {
        this.wrong.add('one waits for room, and keeps money for itself');
      }
    }

    if (new Set(wakeUps.filter(isOpen).map(placeOf)).size < open.size) {
      this.wrong.add('two go at once in one place');
    }
  }

  ends(): void {
    const { wakeUps, spends } = this.juno.work;

    if (wakeUps.some((each) => each.state === 'waiting' || isOpen(each))) {
      this.wrong.add('one still waits once every run ended and was paid');
    }

    if (spends.some((s) => s.charges.some((c) => c.state === 'reserved'))) {
      this.wrong.add('money stays reserved once every run was paid');
    }

    if (
      wakeUps.some(
        (each) =>
          each.state === 'refused' &&
          this.most + 50 <= roomUnder(this.lowest, isAsked(each.causes)),
      )
    ) {
      this.wrong.add('one is refused, though its room was never spent');
    }
  }

  /** The oldest that is open, if there is one. */
  paysSummary(): void {
    const runId = firstOf(this.open);

    if (runId !== undefined) {
      this.open = this.open.slice(1);
      this.juno.work.runIs(runId, { started: true, ended: true });
      this.juno.work.costs(runId, {
        harness: { amount: 0.9, currency: 'USD' },
        metered: { calls: 0, cost: null },
      });
    }
  }

  get hasOpenSummary(): boolean {
    return this.open.length > 0;
  }

  private async summarizes(): Promise<void> {
    this.summaries += 1;

    const { work } = this.juno;
    const runId = `summary_${this.summaries}`;

    this.open = [...this.open, runId];
    work.runIs(runId, { started: true, ended: false });
    await work.untilDone(() => work.summarizes(runId));
  }

  private capsAt(dollars: number): void {
    this.hasGrown ||= dollars > this.ceiling;
    this.ceiling = dollars;
    this.lowest = Math.min(this.lowest, dollars);
    this.juno.work.capsAt(dollars);
  }

  private get month(): string {
    return this.juno.work.now.toISOString().slice(0, 7);
  }

  private get charges() {
    return this.juno.work.spends
      .filter((each) => each.month.value === this.month)
      .flatMap((each) => each.charges);
  }

  // By what is open, or by one that goes before it in the same place. Three questions never come together here.
  private isHeldBack(one: WakeUp, waiting: readonly WakeUp[]): boolean {
    const open = this.juno.work.wakeUps.filter(isOpen);
    const isTaken = open.some((each) => each.isAnswer || !isAsked(each.causes));

    return (
      open.some((each) => placeOf(each) === placeOf(one)) ||
      (isTaken && !isAsked(one.causes)) ||
      waiting.some(
        (each) =>
          placeOf(each) === placeOf(one) && one.isLookBack && !each.isLookBack,
      )
    );
  }

  // Beside all others that are charged this month, and not beside itself.
  private fits(wakeUpId: string, causes: WakeUp['causes']): boolean {
    const others = this.charges
      .filter((each) => each.key !== wakeUpId)
      .reduce((sum, { dollars }) => sum + Math.round(dollars * 100), 0);

    return others + 50 <= roomUnder(this.ceiling, isAsked(causes));
  }

  private hears(event: DomainEvent): void {
    this.most = Math.max(
      this.most,
      ...this.juno.work.spends.map((spend) =>
        spend.charges
          .filter((each) => each.state === 'settled')
          .reduce((sum, { dollars }) => sum + Math.round(dollars * 100), 0),
      ),
    );

    if (event.kind !== 'wake-up.admitted') {
      return;
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const { wakeUpId, causes } = event as WakeUpAdmitted;
    const own = causes.some((each) => !each.isByPerson);
    const answers = causes.some((each) => each.isByPerson);

    if (own) {
      this.wentIn.set(wakeUpId.value, this.month);
    }

    if (own && !answers && !this.fits(wakeUpId.value, causes)) {
      this.wrong.add('one goes without room for it');
    }

    if (own && !this.charges.some((each) => each.key === wakeUpId.value)) {
      this.wrong.add('one goes that this month is not charged for');
    }
  }
}

// Once for each moment at which something could come between.
const wrongIn = async (history: History): Promise<readonly string[]> => {
  const { before, first, meanwhile, after } = history;
  const wrong = new Set<string>();

  for (let at = 1; ; at += 1) {
    const watched = new Watched();
    const { juno } = watched;
    const { work } = juno;
    let moments = 0;

    for (const step of before) {
      await watched.happens(step);
      await juno.comesToRest();
    }

    const comesBetween = async (): Promise<void> => {
      work.between = async () => {};

      for (const step of meanwhile) {
        await (step === ANOTHER_LOOKS
          ? work.delivered()
          : watched.happens(step));
      }
    };

    if (after === 'a call') {
      work.between = async () => {
        moments += 1;

        if (moments === at) {
          await comesBetween();
        }
      };
    } else {
      work.calling = () => {
        moments += 1;

        if (moments === at) {
          work.calling = () => {};
          work.between = comesBetween;
          throw new ServerDied(`Before call ${at}`);
        }
      };
    }

    await juno.happens(first);
    await juno.comesToRest();
    work.calling = () => {};
    work.between = async () => {};

    if (moments < at) {
      return [...wrong];
    }

    watched.rests();

    // Each run ends, until nothing waits.
    for (let left = 6; left > 0 && juno.turns.working; left -= 1) {
      await juno.happens('its run ends');
      await juno.comesToRest();
      watched.rests();
    }

    while (watched.hasOpenSummary) {
      watched.paysSummary();
      await juno.comesToRest();
    }

    for (let left = 6; left > 0 && juno.turns.working; left -= 1) {
      await juno.happens('its run ends');
      await juno.comesToRest();
    }

    watched.ends();

    for (const occurrence of [
      ...before,
      first,
      ...meanwhile.filter((each) => each !== ANOTHER_LOOKS),
    ].filter(wakes)) {
      const fates = fatesOf(juno.turns, occurrence);
      const turns = fates.filter(
        (each, at) =>
          // One whose question was closed before it had a run had no turn.
          (each === 'goes' && fates[at + 1] !== CLOSED) ||
          each.startsWith('refused'),
      ).length;

      if (turns > 1) {
        watched.wrong.add('one has more than one turn');
      }

      if (isForAPerson(occurrence) && !fates.includes('goes')) {
        watched.wrong.add('a person has no answer');
      }
    }

    for (const each of watched.wrong) {
      wrong.add(each);
    }
  }
};

oracleProperty({
  id: 'agent-wake-up-room',
  law: {
    statement:
      'In the moment in which a wake-up goes that no person asked for, $0.50 for it fit under the ceiling of its agent as it is then, beside all else that the agent is charged for in that month. When no task asks either, they fit even without the part of the ceiling that is kept for questions: a fifth of it, and $0.50 at least. And the $0.50 are reserved in that month. That holds too when the wake-up had its $0.50 before and somebody changed the ceiling, a month began, a person or a question went first, another server looked or a server died in between. Its own $0.50 are never counted beside themselves. When there is no room any more, it is refused or waits like a new one, and its $0.50 are free again. What was reserved for one that another went before holds nobody back. Nothing is reserved for one that another server refused, or whose question was closed before it had a run, not even for a moment in which nobody works. One that went keeps its charge in the month in which it went, unless it lapses or its question was closed before it had a run.',
    authority:
      "The glossary of CONTRIBUTING.md on agent charge and wake-up ('waits until it may go and the ceiling has room'). AdmitWakeUps: 'Lets the wake-ups of an agent go in the order of WakeUpAdmission, as long as a lane is free and there is room under its ceiling.' AgentSpend: 'Whether one more wake-up fits under the ceiling.' and 'A fifth of the ceiling, and room for one at least, is kept for questions of tasks.' AdmitWakeUps.withoutOthersWaiting: 'One that still waits reserves anew when its turn comes.' WakeUpAdmission: 'What a person asked for goes first, and neither a pause nor the ceiling holds it back.'",
    limits:
      'One change of the room at a time, and between two calls of the first server, never inside a transaction of it: agent-wake-up-races asks the database for that.',
  },
  owns: [
    'src/contexts/agents/application/services/admit-wake-ups.service.ts#AdmitWakeUps.next',
    'src/contexts/agents/domain/services/wake-up-admission.ts#WakeUpAdmission.room',
    'src/contexts/agents/domain/services/wake-up-admission.ts#WakeUpAdmission.mayGo',
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.roomUnder',
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.roomForOwnWork',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.join',
  ],
  histories: HISTORIES,
  label: ({ before, first, meanwhile, after }) =>
    `${[...before, first].join(', ')}, and after ${after} ${meanwhile.join(', ')}`,
  resolve: (history: History) => history,
  model: () => [] as const,
  driver: noting(async (history, observe) => {
    observe('wrong', await wrongIn(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'wrong',
      'each goes with room for it, and none is held back without a reason',
      seen(observations, 'wrong'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'one goes without room',
      law: 'each goes with room for it, and none is held back without a reason',
      history: { enumerated: 0 },
      corrupt: saying('wrong', ['one goes without room for it']),
    },
  ],
});
