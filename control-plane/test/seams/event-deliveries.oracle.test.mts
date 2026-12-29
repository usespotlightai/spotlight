// What becomes of an event for a subscriber in trouble, and of everything beside it.
//
//   it fails; it works                             // → heard at once and after 2 seconds, then done
//   its server stops while it runs; it works       // → another server lets it run: at once, or once the lease of 5 minutes ended
//   its server hangs for 6 minutes and then fails   // → the late failure of a call costs no try, also while another server runs it
//   its server hangs for 6 minutes; it works       // → a call to the outside is taken over; the late first run counts for nothing
//   it fails 8 times                               // → given up, and reported once
import type { DomainEventSubscriber } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { subscribing } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { type EventServer, eventServer } from './event-servers';
import { noting, saying, seen, sequences } from './histories';
import { OutboxInMemory } from './outbox-in-memory';

const TROUBLES = [
  'it fails',
  'it fails with something that is no proper error',
  'it fails, and the first write of that fails too',
  'its server stops while it runs',
  'its server hangs for 6 minutes',
  'it works, but the write that it is done fails',
  'it works, but the commit fails',
  'it works and is stored, but the answer is lost',
] as const;

const MORE_TROUBLES = [
  ...TROUBLES,
  'it fails, that is stored, but its server hears so only after the next try',
  'it stores something and then fails',
  'its server hangs for 6 minutes and then fails',
] as const;

// Nobody has taken the call over when its server fails, so that failure still counts.
const ALONE =
  'its server hangs for 6 minutes and fails before another one runs it';

type Trouble = (typeof MORE_TROUBLES)[number] | typeof ALONE;

type Kind = 'works in the database' | 'calls the outside';

interface History {
  readonly subscriber: Kind;
  // How often it failed plainly before the troubles.
  readonly failedBefore: number;
  // What happens at each next run; after them it works.
  readonly troubles: readonly Trouble[];
}

interface Fate {
  readonly runs: readonly number[];
  readonly end: string;
  readonly reports: number;
  // How many events that it raised were stored.
  readonly raised: number;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const TRIES = 8;

const expectedOf = ({ subscriber, failedBefore, troubles }: History): Fate => {
  const calls = subscriber === 'calls the outside';
  const runs: number[] = [];
  let now = 0;
  let tries = 0;

  const done = (): Fate => ({
    runs,
    end: `done at ${now}`,
    reports: 0,
    raised: 1,
  });

  for (const trouble of [
    ...Array.from({ length: failedBefore }, () => 'it fails' as const),
    ...troubles,
  ]) {
    runs.push(now);

    if (trouble === 'it works and is stored, but the answer is lost') {
      return done();
    }

    if (trouble === 'its server hangs for 6 minutes') {
      now += 6 * MINUTE;

      // Nobody takes work in the database from a server that still holds it; a call is taken over once its lease ended.
      if (!calls) {
        return done();
      }
      continue;
    }

    if (trouble === 'its server stops while it runs') {
      now += calls ? 5 * MINUTE : 0;
      continue;
    }

    if (trouble === ALONE) {
      now += 6 * MINUTE;
    }

    if (trouble === 'its server hangs for 6 minutes and then fails') {
      now += 6 * MINUTE;

      // Another server runs the call by then, and that run alone counts. Work in the database is nobody else's, so it fails like any other.
      if (calls) {
        continue;
      }
    }

    if (
      calls &&
      trouble === 'it fails, and the first write of that fails too'
    ) {
      now += 5 * MINUTE;
      continue;
    }

    tries += 1;

    if (tries === TRIES) {
      return { runs, end: `given up at ${now}`, reports: 1, raised: 0 };
    }

    now += 2 ** tries * SECOND;
  }

  runs.push(now);

  return done();
};

const TRIED: readonly Trouble[] = [
  'it fails',
  'it fails with something that is no proper error',
  'it works, but the write that it is done fails',
  'it works, but the commit fails',
  'it fails, that is stored, but its server hears so only after the next try',
  'it stores something and then fails',
  ALONE,
];

const costsTry = (subscriber: Kind, trouble: Trouble): boolean =>
  TRIED.includes(trouble) ||
  (subscriber === 'works in the database' &&
    (trouble === 'it fails, and the first write of that fails too' ||
      trouble === 'its server hangs for 6 minutes and then fails'));

// The last try fails, and its report is wrong: see the limits.
const isReportedWrongly = (history: History): boolean =>
  history.troubles.some(
    (trouble, at) =>
      trouble ===
        (history.subscriber === 'calls the outside'
          ? 'it fails, and the first write of that fails too'
          : 'it fails, that is stored, but its server hears so only after the next try') &&
      history.failedBefore +
        history.troubles
          .slice(0, at)
          .filter((each) => costsTry(history.subscriber, each)).length ===
        TRIES - 1,
  );

const EVERY: readonly History[] = (
  ['works in the database', 'calls the outside'] as const
).flatMap((subscriber) => [
  ...[
    ...sequences(MORE_TROUBLES, 3),
    ...sequences(TROUBLES, 4).filter((troubles) => troubles.length === 4),
  ].map((troubles) => ({ subscriber, failedBefore: 0, troubles })),
  ...sequences(MORE_TROUBLES, 3).map((troubles) => ({
    subscriber,
    failedBefore: TRIES - 2,
    troubles,
  })),
  // For work in the database it is the same as a server that hangs and then fails.
  ...(subscriber === 'calls the outside' ? [0, TRIES - 2] : []).flatMap(
    (failedBefore) =>
      sequences<Trouble>([...MORE_TROUBLES, ALONE], 3)
        .filter((troubles) => troubles.includes(ALONE))
        .map((troubles) => ({ subscriber, failedBefore, troubles })),
  ),
]);

// What a call stores by itself, outside of any transaction, stays stored when it fails.
const isStoredOutside = ({ subscriber, troubles }: History): boolean =>
  subscriber === 'calls the outside' &&
  troubles.includes('it stores something and then fails');

const HISTORIES = EVERY.filter(
  (history) => !isReportedWrongly(history) && !isStoredOutside(history),
);

const START = Date.UTC(2026, 11, 24);
const TROUBLED = 'oracle.troubled';
const DATABASE = 'oracle.database';
const CALLS = 'oracle.calls';
const ANSWERS = 'oracle.answers';

class Rang implements DomainEvent {
  readonly kind = 'oracle.rang';

  constructor(readonly name: string) {}
}

class Answered implements DomainEvent {
  readonly kind = 'oracle.answered';

  constructor(readonly by: string) {}
}

const FAILING: Partial<Record<Trouble, () => unknown>> = {
  'it fails': () => new Error('nobody home'),
  'it fails with something that is no proper error': () =>
    Object.assign(new Error('nobody home'), { message: { code: 7 } }),
  'it fails, and the first write of that fails too': () =>
    new Error('nobody home'),
  'its server stops while it runs': () => new Error('the process is gone'),
  'it fails, that is stored, but its server hears so only after the next try':
    () => new Error('nobody home'),
  'it stores something and then fails': () => new Error('nobody home'),
  'its server hangs for 6 minutes and then fails': () =>
    new Error('nobody home'),
  [ALONE]: () => new Error('nobody home'),
};

interface Walked {
  readonly fate: Fate;
  // When each of the others ran.
  readonly others: Readonly<Record<string, readonly number[]>>;
}

const walked = async (history: History): Promise<Walked> => {
  const database = new OutboxInMemory();
  const left: Trouble[] = [
    ...Array.from({ length: history.failedBefore }, () => 'it fails' as const),
    ...history.troubles,
  ];
  const runs: number[] = [];
  const others: Record<string, number[]> = {};
  const reports: string[] = [];
  let now = 0;
  let ids = 0;

  const passOf = new Map<EventServer, Promise<unknown>>();
  // The passes that go on after the one that hung, so that its failure is heard while they run.
  const takingOver: Promise<void>[] = [];
  // The servers that hang and then work: each waits for the pass after it.
  const hanging: EventServer[] = [];
  let hung: {
    readonly isTaken: () => void;
    readonly ends?: Promise<unknown>;
  } | null = null;

  // Each pass is one of another server, as each has its own turn.
  const passes = async (): Promise<void> => {
    const server = serving();
    // A server logs an error of a pass and goes on with the next.
    const pass = server.delivery.processDue('contexts').catch(() => undefined);
    passOf.set(server, pass);
    await pass;
  };

  const troubled = async (
    server: EventServer,
  ): Promise<readonly DomainEvent[]> => {
    const trouble = left.shift();
    runs.push(now);

    if (hung) {
      const { isTaken, ends } = hung;
      hung = null;
      isTaken();
      await ends;
      // The servers that hung before say their late word first, so that the trouble of this run meets this run.
      for (const each of hanging) {
        await passOf.get(each);
      }
    }

    if (trouble === 'its server hangs for 6 minutes') {
      hanging.push(server);
      await passes();
      now += 6 * MINUTE;
      await passes();
    }
    if (trouble === 'its server hangs for 6 minutes and then fails') {
      await passes();
      now += 6 * MINUTE;
      const taken = new Promise<void>((resolve) => {
        hung = { isTaken: resolve, ends: passOf.get(server) };
      });
      const next = passes();
      takingOver.push(next);
      // Nobody takes over what works in the database.
      await Promise.race([taken, next]);
      hung = null;
    }
    if (trouble === ALONE) {
      await passes();
      now += 6 * MINUTE;
    }
    if (trouble === 'its server stops while it runs') {
      server.stop();
    }
    if (
      trouble === 'it works, but the write that it is done fails' ||
      trouble === 'it fails, and the first write of that fails too'
    ) {
      database.trouble = 'a write fails';
    }
    if (trouble === 'it works, but the commit fails') {
      database.trouble = 'a commit fails';
    }
    if (trouble === 'it works and is stored, but the answer is lost') {
      database.trouble = 'an answer is lost';
    }
    if (
      trouble ===
      'it fails, that is stored, but its server hears so only after the next try'
    ) {
      database.trouble = 'an answer is lost';
      database.meanwhile = async () => {
        await passes();
        const next = waiting();

        if (next.length > 0) {
          now = Math.max(now, Math.min(...next));
          await passes();
        }
      };
    }
    if (trouble === 'it stores something and then fails') {
      await server.outbox.record([new Answered('a run that failed')]);
    }

    const failing = trouble && FAILING[trouble];

    if (failing) {
      throw failing();
    }

    return [new Answered(TROUBLED)];
  };

  const other =
    (name: string) =>
    async (event: Rang | Answered): Promise<void> => {
      const heard = `${name} ${event instanceof Rang ? event.name : event.by}`;
      (others[heard] ??= []).push(now);
    };

  const serving = (): EventServer => {
    const subscribers: readonly DomainEventSubscriber[] = [
      {
        name: TROUBLED,
        kinds: ['oracle.rang'],
        callsOut: history.subscriber === 'calls the outside',
        handle: async (event) => {
          if (!(event instanceof Rang)) {
            throw new Error('Nothing but a ring reaches this one');
          }
          if (event.name === 'first') {
            return troubled(server);
          }
          await other(TROUBLED)(event);
          return [];
        },
      },
      subscribing<Rang>(DATABASE, ['oracle.rang'], other(DATABASE), {
        callsOut: false,
      }),
      subscribing<Rang>(CALLS, ['oracle.rang'], other(CALLS), {
        callsOut: true,
      }),
      subscribing<Answered>(ANSWERS, ['oracle.answered'], other(ANSWERS), {
        callsOut: false,
      }),
    ];
    const server: EventServer = eventServer(
      database,
      {
        now: () => new Date(START + now),
        id: () => `event_${++ids}`,
        reported: (source) => reports.push(source),
      },
      { events: [Rang, Answered], subscribers },
    );

    return server;
  };

  await serving().outbox.record([new Rang('first'), new Rang('second')]);

  const waiting = (): number[] =>
    [...database.deliveries.values()].flatMap((each) =>
      each.deliveredAt || each.deadLetteredAt
        ? []
        : [each.dueAt.getTime() - START],
    );

  const turns = async (): Promise<void> => {
    await passes();

    while (takingOver.length > 0) {
      await takingOver.shift();
    }
  };

  // Two passes at each moment, and one just before the next delivery is due.
  for (let turn = 0; turn < 60 && waiting().length > 0; turn += 1) {
    const next = Math.min(...waiting());

    if (next > now) {
      now = next - 1;
      await turns();
      now = next;
    }
    await turns();
    await turns();
  }

  const row = [...database.deliveries.values()].find(
    (each) => each.eventId === 'event_1' && each.subscriber === TROUBLED,
  );
  const end = row?.deliveredAt
    ? `done at ${row.deliveredAt.getTime() - START}`
    : row?.deadLetteredAt
      ? `given up at ${row.deadLetteredAt.getTime() - START}`
      : 'still waiting';

  return {
    fate: {
      runs,
      end,
      reports: reports.length,
      raised: [...database.events.values()].filter(
        (each) => each.kind === 'oracle.answered',
      ).length,
    },
    others,
  };
};

// The others have no trouble, so they run once each, at the very moment the events were stored.
const othersOf = (fate: Fate): Readonly<Record<string, readonly number[]>> => ({
  [`${DATABASE} first`]: [0],
  [`${CALLS} first`]: [0],
  [`${TROUBLED} second`]: [0],
  [`${DATABASE} second`]: [0],
  [`${CALLS} second`]: [0],
  ...(fate.raised > 0
    ? { [`${ANSWERS} ${TROUBLED}`]: [Number(fate.end.split(' ')[2])] }
    : {}),
});

const sorted = (record: Readonly<Record<string, readonly number[]>>) =>
  Object.fromEntries(
    Object.entries(record).sort(([one], [other]) => (one < other ? -1 : 1)),
  );

oracleProperty({
  id: 'event-deliveries',
  law: {
    statement:
      'A stored event reaches each of its subscribers, or that subscriber is given up after 8 tries that failed, and reported once. A try that failed is followed by the next after 2 seconds, then 4, 8 and so on. A server that stops costs no try: another one lets the subscriber run again at once, or, when it calls the outside, once the lease of 5 minutes ended. A call to the outside whose failure cannot be written costs no try either and waits for the same 5 minutes. Once another server took a call over, what the first one says of it counts for nothing, a failure too, and also while the other one runs it. As long as nobody took it over, a failure costs a try, however late it comes. The event is done for a subscriber only when a run of it worked and that was stored, and what the subscriber raised is stored exactly once, with the run that counts. The other subscribers of the event, and the other events, run once each and at once while another server works, whatever happens to the one in trouble; on one server alone, a run that hangs holds up its lane.',
    authority:
      "event-delivery-races.e2e-spec.ts: 'delivers every committed event to each subscriber, unless it gave the delivery up', 'gives a delivery up exactly once, after its last attempt', 'settles each delivery once, and records what its subscriber raised once' and 'tries a subscriber in the claiming transaction once per attempt, each after the backoff of the last'. event-outbox.e2e-spec.ts: 'retries a failing subscriber later, without troubling the others' and 'is taken over by another instance once its lease ended, and what the first raises late counts for nothing'. The operation redeliverEventDeliveries of admin-event-deliveries.controller.ts: Spotlight tries each event delivery 8 times, then logs that it gave up.",
    limits:
      'One subscriber of one of two events is in trouble, at most four times after it was stored, or three after six plain failures. A late answer about a failure, a run that stores something and then fails, and a server that hangs and then fails, come in the histories of up to three. That failure comes just after another server began the call, or before any did; one that works after it hung is heard only once the run of the other server ended, and never while nobody took the call over. Servers take turns, so no two claims happen at the same instant, and only a server that hangs overlaps with others. What a call to the outside stores by itself before it fails stays stored, and is not here. A call to the outside that says it left its work at a stop is given back sooner or later than its lease, as it asks, and costs no try; that is not here. An event that crashes its server each time is tried without end. A write or commit of the lease itself that fails costs a try; that is not here. The clocks of the servers are taken as equal. The row of a machine that is lost stays locked until Postgres notices that its connection is gone; here that is at once. The time a run takes, the renewal of leases and a call that never ends are not here. Neither is the lane of the sinks, with its own retry and its kinds by prefix. Two cases of the report are not here: when the 8th try of a call to the outside fails and that cannot be stored, it is reported as given up but runs once more after the lease; and when it is stored but the answer of that is lost, a subscriber that works in the database is given up without a report. No order between events is promised, so none is checked. Taken for granted of Postgres: a transaction commits whole or not at all, a claim skips a row that another holds, and a savepoint undoes only its own part; event-delivery-races.e2e-spec.ts runs on a real one.',
  },
  owns: [
    'src/platform/events/event-delivery.ts#EventDelivery.processDue',
    'src/platform/events/event-delivery.ts#EventDelivery.claimNext',
    'src/platform/events/event-delivery.ts#EventDelivery.deliverLeased',
    'src/platform/events/event-delivery.ts#EventDelivery.settled',
    'src/platform/events/event-delivery.ts#EventDelivery.unsettled',
    'src/platform/events/event-delivery.ts#EventDelivery.failed',
    'src/platform/events/event-delivery.ts#EventDelivery.nextDue',
    'src/platform/events/event-outbox.ts#EventOutbox.record',
    'src/shared-kernel/application/services/text-of-error.ts#textOfError',
  ],
  histories: HISTORIES,
  label: ({ subscriber, failedBefore, troubles }) =>
    `one that ${subscriber}, ${failedBefore} failures before: ${troubles.join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const { fate, others } = await walked(history);
    observe('fate', fate);
    observe('others', sorted(others));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'others',
      'the others run once each, at once',
      seen(observations, 'others'),
      sorted(othersOf(expected)),
    ) ??
    differs(
      'fate',
      'when the one in trouble runs, and how that ends',
      seen(observations, 'fate'),
      expected,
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
      name: 'another subscriber waits for the one in trouble',
      law: 'the others run once each, at once',
      history: { enumerated: 0 },
      corrupt: saying('others', { [`${DATABASE} first`]: [2 * SECOND] }),
    },
    {
      name: 'an event is done before its subscriber ran',
      law: 'when the one in trouble runs, and how that ends',
      history: { enumerated: 0 },
      corrupt: saying('fate', {
        runs: [],
        end: 'done at 0',
        reports: 0,
        raised: 0,
      }),
    },
  ],
});
