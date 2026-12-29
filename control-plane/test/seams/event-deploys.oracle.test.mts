// Who hears an event while an old and a new version of Spotlight run side by side.
//
//   the old version stores a ring; the new one works     // → the subscriber of both hears it, from the new version
//   the new version stores a chime; the old one works    // → nobody yet: the old version does not know that anybody hears it
//   the same; the new one works                          // → both subscribers hear it, once each
//   the new version stores a ring with a part of a new type; the old one works alone for 10 minutes; the new one works
//                                                        // → both hear it, from the new version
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
  'the new version stores a ring with a part of a new type',
  'the old version works',
  'the old version works alone for 10 minutes',
  'the new version works',
  'a day passes',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  // Whether the subscriber of both versions calls the outside.
  readonly callsOut: boolean;
  readonly steps: readonly Step[];
}

type Version = 'old' | 'new';

// Which subscriber heard which event, and the version that let it run, or was given up; sorted within one step.
type Heard = readonly string[];

interface Waiting {
  readonly event: number;
  readonly subscriber: 'known' | 'fresh';
  // The versions that let the subscriber run.
  readonly by: readonly Version[];
  // The old version claims it, but does not know the type of its part.
  readonly isPuzzling: boolean;
  readonly stored: number;
  due: number;
  tries: number;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TRIES = 8;

const expectedOf = ({ steps }: History): readonly Heard[] => {
  let waiting: Waiting[] = [];
  let events = 0;
  let now = 0;

  const stores = (
    subscribers: readonly Pick<Waiting, 'subscriber' | 'by'>[],
    isNewPart = false,
  ): Heard => {
    events += 1;
    waiting.push(
      ...subscribers.map((each) => ({
        ...each,
        event: events,
        isPuzzling: isNewPart && each.subscriber === 'known',
        stored: now,
        due: now,
        tries: 0,
      })),
    );
    return [];
  };
  // For a day it waits half a minute each time; after that each time is a try that failed.
  const isGivenUp = (each: Waiting): boolean => {
    if (now - each.stored < DAY) {
      each.due = now + 30 * SECOND;
      return false;
    }
    each.tries += 1;
    each.due = now + 2 ** each.tries * SECOND;
    return each.tries === TRIES;
  };
  const works = (version: Version): Heard => {
    const heard: string[] = [];
    waiting = waiting.filter((each) => {
      if (each.due > now) {
        return true;
      }
      if (each.by.includes(version)) {
        heard.push(`${each.subscriber} hears ${each.event} from ${version}`);
        return false;
      }
      if (version === 'old' && each.isPuzzling && isGivenUp(each)) {
        heard.push(`${each.subscriber} is given up`);
        return false;
      }
      return true;
    });

    return heard;
  };
  const both = { subscriber: 'known', by: ['old', 'new'] } as const;
  const known = { subscriber: 'known', by: ['new'] } as const;
  const fresh = { subscriber: 'fresh', by: ['new'] } as const;
  const after = (step: Step): Heard => {
    switch (step) {
      case 'the old version stores a ring':
        return stores([both]);
      case 'the new version stores a ring':
        return stores([both, fresh]);
      case 'the new version stores a chime':
        return stores([known, fresh]);
      case 'the new version stores a ring with a part of a new type':
        return stores([known, fresh], true);
      case 'the old version works':
        return works('old');
      case 'the old version works alone for 10 minutes': {
        const heard: string[] = [];

        for (let half = 0; half < 20; half += 1) {
          heard.push(...works('old'));
          now += 30 * SECOND;
        }

        return heard;
      }
      case 'the new version works':
        return works('new');
      case 'a day passes':
        now += DAY;
        return [];
    }
  };
  const all = steps.map((step) => [...after(step)].sort());

  // What is left for the new version an hour later.
  now += HOUR;

  return [...all, [...works('new')].sort()];
};

const HISTORIES: readonly History[] = [false, true].flatMap((callsOut) =>
  sequences(STEPS, 4)
    .filter((steps) => steps.length > 0)
    .map((steps) => ({ callsOut, steps })),
);

// One in which the old version gives up a delivery, and tells of it.
const isGivenUpOnce = ({ steps }: History): boolean =>
  steps.join('; ') ===
  'the new version stores a ring with a part of a new type; a day passes; the old version works alone for 10 minutes';

const START = Date.UTC(2026, 11, 24);

class Bell {
  constructor(readonly tone: string) {}
}

class Rang implements DomainEvent {
  readonly kind = 'oracle.rang';

  constructor(
    readonly number: number,
    readonly bell: Bell | null = null,
  ) {}
}

class Chimed implements DomainEvent {
  readonly kind = 'oracle.chimed';

  constructor(readonly number: number) {}
}

const walked = async ({
  callsOut,
  steps,
}: History): Promise<readonly Heard[]> => {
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
        reported: (source) => heard.push(`${source} is given up`),
      },
      {
        events: version === 'old' ? [Rang] : [Rang, Chimed, Bell],
        subscribers: [
          subscribing('known', kinds, hearing('known'), { callsOut }),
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

  for (const step of steps) {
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
      case 'the new version stores a ring with a part of a new type':
        await fresh.outbox.record([new Rang(++events, new Bell('low'))]);
        break;
      case 'the old version works':
        await old.delivery.processDue('contexts');
        break;
      case 'the old version works alone for 10 minutes':
        for (let half = 0; half < 20; half += 1) {
          await old.delivery.processDue('contexts');
          now += 30 * SECOND;
        }
        break;
      case 'a day passes':
        now += DAY;
        break;
      case 'the new version works':
        await fresh.delivery.processDue('contexts');
        break;
    }

    all.push(heard.sort());
  }

  // Longer than any lease, so a run that was not stored as done would come again.
  heard = [];
  now += HOUR;
  await fresh.delivery.processDue('contexts');
  all.push(heard.sort());

  return all;
};

oracleProperty({
  id: 'event-deploys',
  law: {
    statement:
      'While an old and a new version of Spotlight run side by side, each event reaches every subscriber that the version that stored it knows for its kind, once, unless its delivery was given up. A version lets a subscriber run only when it has that subscriber, knows that it hears the kind, and knows the type of every part of the event. When the old version does not know the kind, the event waits untouched. When it knows the kind but not the type of a part, it looks again later, and that costs no try during the first day after the event was stored. After that day each look is a try that failed: the delivery to that subscriber is given up after 8 of them, and reported once.',
    authority:
      "event-delivery.ts: 'During a deploy, an instance never settles a delivery that only a newer instance can handle, except that after a day it counts attempts for a type it does not know'. event-outbox.e2e-spec.ts: 'leaves a delivery that only a newer instance can handle to that instance' and 'leaves a new kind of an existing subscriber to the instance that hears it'. event-delivery.spec.ts: 'waits half a minute, and counts no try, when it does not know a type in the event', 'counts a try for an unknown type once the event is a day old' and 'counts a try for an event that is broken in another way'. CONTRIBUTING.md, Hearing: an instance claims only the deliveries that it can handle.",
    limits:
      'One subscriber that both versions have, which works in the database or calls the outside, and one that only the new one has. A kind of event that both hear and one that only the new version hears. At most four steps, and the new version once more an hour later. Every run works. The lane of the sinks is not here. While the old version works alone it looks every 30 seconds, not every second. Who hears what does not show how long an event with an unknown type waits, so event-delivery.spec.ts alone holds the 30 seconds. A new subscriber never hears an event that the old version stored, as CONTRIBUTING.md says. A new version that changes a type both know, under the same name, is not here, and neither is a deploy that takes a subscriber away. The array condition of the real query is read by the outbox in memory, not by Postgres; event-outbox.e2e-spec.ts runs it there.',
  },
  owns: [
    'src/platform/events/event-delivery.ts#EventDelivery.nextDue',
    'src/platform/events/event-delivery.ts#EventDelivery.failed',
    'src/platform/events/event-delivery.ts#EventDelivery.awaitsNewer',
    'src/platform/events/event-codec.ts#EventCodec.decode',
    'src/platform/events/event-outbox.ts#EventOutbox.stored',
    'src/platform/events/event-subscribers.ts#EventSubscribers.hears',
    'src/platform/events/event-subscribers.ts#EventSubscribers.lane',
    'src/platform/events/event-subscribers.ts#EventSubscribers.subscribersHearing',
    'src/platform/events/heard-deliveries.ts#heardDeliveries',
  ],
  histories: HISTORIES,
  label: ({ callsOut, steps }) =>
    `${callsOut ? 'calls the outside' : 'works in the database'}: ${steps.join('; ')}`,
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
    {
      name: 'a delivery is given up without a report',
      law: 'who hears what at each step, and from which version',
      history: { enumerated: HISTORIES.findIndex(isGivenUpOnce) },
      corrupt: saying('steps', [[], [], [], ['fresh hears 1 from new']]),
    },
  ],
});
