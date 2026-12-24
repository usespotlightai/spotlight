// Who hears an event while an old and a new version of Spotlight run side by side.
//
//   the old version stores a ring; the new one works     // → the subscriber of both hears it, from the new version
//   the new version stores a chime; the old one works    // → nobody yet: the old version does not know that anybody hears it
//   the same; the new one works                          // → both subscribers hear it, once each
import { subscribing } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { eventServer } from './event-servers';
import { noting, saying, seen, sequences } from './histories';
import { OutboxInMemory } from './outbox-in-memory';

const STEPS = [
  'the old version stores a ring',
  'the new version stores a ring',
  'the new version stores a chime',
  'the old version works',
  'the new version works',
] as const;

type Step = (typeof STEPS)[number];

type History = readonly Step[];

type Version = 'old' | 'new';

// Which subscriber heard which event, and the version that let it run; in the order of the steps, sorted within one.
type Heard = readonly string[];

interface Waiting {
  readonly event: number;
  readonly subscriber: 'known' | 'fresh';
  readonly by: readonly Version[];
}

const expectedOf = (history: History): readonly Heard[] => {
  let waiting: Waiting[] = [];
  let events = 0;

  // The last entry is what is left for the new version an hour later.
  const works = (version: Version): Heard => {
    const heard = waiting.filter((each) => each.by.includes(version));
    waiting = waiting.filter((each) => !each.by.includes(version));

    return heard
      .map((each) => `${each.subscriber} hears ${each.event} from ${version}`)
      .sort();
  };

  const steps = history.map((step): Heard => {
    switch (step) {
      case 'the old version stores a ring':
        waiting.push({
          event: ++events,
          subscriber: 'known',
          by: ['old', 'new'],
        });
        return [];
      case 'the new version stores a ring':
        events += 1;
        waiting.push(
          { event: events, subscriber: 'known', by: ['old', 'new'] },
          { event: events, subscriber: 'fresh', by: ['new'] },
        );
        return [];
      case 'the new version stores a chime':
        events += 1;
        waiting.push(
          { event: events, subscriber: 'known', by: ['new'] },
          { event: events, subscriber: 'fresh', by: ['new'] },
        );
        return [];
      case 'the old version works':
        return works('old');
      case 'the new version works':
        return works('new');
    }
  });

  return [...steps, works('new')];
};

const HISTORIES: readonly History[] = sequences(STEPS, 5).filter(
  (history) => history.length > 0,
);

const START = Date.UTC(2026, 11, 24);

// Longer than any lease, so a run that was not stored as done would come again.
const AN_HOUR = 60 * 60 * 1_000;

class Rang implements DomainEvent {
  readonly kind = 'oracle.rang';

  constructor(readonly number: number) {}
}

class Chimed implements DomainEvent {
  readonly kind = 'oracle.chimed';

  constructor(readonly number: number) {}
}

const walked = async (history: History): Promise<readonly Heard[]> => {
  const database = new OutboxInMemory();
  let heard: string[] = [];
  let ids = 0;
  let events = 0;
  let now = START;

  const running = (version: Version) => {
    const hearing =
      (name: string) =>
      async (event: Rang | Chimed): Promise<void> => {
        heard.push(`${name} hears ${event.number} from ${version}`);
      };
    const kinds =
      version === 'old' ? ['oracle.rang'] : ['oracle.rang', 'oracle.chimed'];

    return eventServer(
      database,
      {
        now: () => new Date(now),
        id: () => `event_${++ids}`,
        reported: () => {},
      },
      {
        events: version === 'old' ? [Rang] : [Rang, Chimed],
        subscribers: [
          subscribing('known', kinds, hearing('known'), { callsOut: false }),
          ...(version === 'new'
            ? [
                subscribing('fresh', kinds, hearing('fresh'), {
                  callsOut: true,
                }),
              ]
            : []),
        ],
      },
    );
  };
  const old = running('old');
  const fresh = running('new');
  const all: Heard[] = [];

  for (const step of history) {
    heard = [];

    switch (step) {
      case 'the old version stores a ring':
        await old.outbox.record([new Rang(++events)]);
        break;
      case 'the new version stores a ring':
        await fresh.outbox.record([new Rang(++events)]);
        break;
      case 'the new version stores a chime':
        await fresh.outbox.record([new Chimed(++events)]);
        break;
      case 'the old version works':
        await old.delivery.processDue('contexts');
        break;
      case 'the new version works':
        await fresh.delivery.processDue('contexts');
        break;
    }

    all.push(heard.sort());
  }

  heard = [];
  now += AN_HOUR;
  await fresh.delivery.processDue('contexts');
  all.push(heard.sort());

  return all;
};

oracleProperty({
  id: 'event-deploys',
  law: {
    statement:
      'While an old and a new version of Spotlight run side by side, each event reaches every subscriber that the version that stored it knows for its kind, once. A version lets a subscriber run only when it has that subscriber and knows that it hears the kind. Whatever the old version cannot handle waits, untouched, until the new version works, however often the old one works before.',
    authority:
      "event-delivery.ts: 'During a deploy, an instance never settles a delivery that only a newer instance can handle'. event-outbox.e2e-spec.ts: 'leaves a delivery that only a newer instance can handle to that instance' and 'leaves a new kind of an existing subscriber to the instance that hears it'. CONTRIBUTING.md, Hearing: an instance claims only the deliveries that it can handle.",
    limits:
      'One subscriber that both versions have and one that only the new one has, a kind of event that both hear and one that only the new version hears, at most five steps at one moment, and the new version once more an hour later. Every run works. An event of a kind that the old version hears, but with a part whose type it does not know, is not here: the old version spends tries on it. Neither is a new subscriber for an event that the old version stored: it never hears it. A deploy that takes a subscriber away is not here. The array condition of the real query is read by the outbox in memory, not by Postgres; event-outbox.e2e-spec.ts runs it there.',
  },
  owns: [
    'src/platform/events/event-delivery.ts#EventDelivery.nextDue',
    'src/platform/events/event-outbox.ts#EventOutbox.stored',
    'src/platform/events/event-subscribers.ts#EventSubscribers.hears',
    'src/platform/events/event-subscribers.ts#EventSubscribers.lane',
    'src/platform/events/event-subscribers.ts#EventSubscribers.subscribersHearing',
    'src/platform/events/heard-deliveries.ts#heardDeliveries',
  ],
  histories: HISTORIES,
  label: (history) => history.join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('steps', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'who hears what at each step, and from which version',
      seen(observations, 'steps'),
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
      name: 'a subscriber hears an event before anybody works',
      law: 'who hears what at each step, and from which version',
      history: { enumerated: 0 },
      corrupt: saying('steps', [['known hears 1 from old']]),
    },
  ],
});
