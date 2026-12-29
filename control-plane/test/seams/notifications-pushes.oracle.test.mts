// Which browsers a notice reaches, as people turn notifications on and off, use each other's browser, and push services refuse, fail or forget.
//
//   ada turns on her laptop and her phone; a notice for ada   // → both, each sealed with its own keys
//   ada turns on the laptop, then bea does; a notice for ada  // → none: the laptop is bea's now
//   the service says that the laptop is gone                  // → Spotlight forgets it
//   it says so while ada turns it on again                    // → Spotlight keeps it
//   the service of the laptop fails                           // → the phone still gets it, and the laptop when it is tried again
//   it fails, and ada answers the question meanwhile          // → nothing more goes out, and it is not tried again
//   it fails, and the task goes to a colleague meanwhile     // → nothing more goes out, though the question waits
//   it fails, and a colleague only opens the question         // → ada still gets it when it is tried again
//   it fails, and the title is changed meanwhile              // → what is tried again has the new title
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { SubscribeToPushHandler } from '@notifications/application/commands/handlers/subscribe-to-push.handler';
import { UnsubscribeFromPushHandler } from '@notifications/application/commands/handlers/unsubscribe-from-push.handler';
import { SubscribeToPushCommand } from '@notifications/application/commands/subscribe-to-push.command';
import { UnsubscribeFromPushCommand } from '@notifications/application/commands/unsubscribe-from-push.command';
import type {
  WebPushOutcome,
  WebPushTarget,
} from '@notifications/application/ports/web-push.port';
import { ArrivalDeliveries } from '@notifications/application/services/arrival-deliveries.service';
import { PushReceipts } from '@notifications/application/services/push-receipts.service';
import { PushSubscription } from '@notifications/domain/aggregates/push-subscription.aggregate';
import { PushSubscriptionVersionConflictError } from '@notifications/domain/exceptions/push-subscription-version-conflict.error';
import type { PushSubscriptionRepository } from '@notifications/domain/repositories/push-subscription.repository';
import {
  EveryScope,
  InMemoryEffects,
} from '@shared-kernel/application/ports/effects.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { MemberInboxesPort } from '@work/application/ports/member-inboxes.port';

import { noting, saying, seen, sequences } from './histories';

const START = Date.UTC(2026, 10, 8, 10);

const BROWSERS = {
  laptop: 'https://fcm.googleapis.com/fcm/send/laptop',
  phone: 'https://web.push.apple.com/phone',
} as const;

type Browser = keyof typeof BROWSERS;
type Person = 'ada' | 'bea';

const NAMES: readonly Browser[] = ['laptop', 'phone'];
const PEOPLE: readonly Person[] = ['ada', 'bea'];

// Each time that a browser is subscribed anew it has other keys.
type Keys = 'first' | 'second';

const KEYS = {
  first: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) },
  second: { p256dh: 'c'.repeat(87), auth: 'd'.repeat(22) },
} as const;

type Change =
  | {
      readonly kind: 'on';
      readonly by: Person;
      readonly browser: Browser;
      readonly keys: Keys;
    }
  | { readonly kind: 'off'; readonly by: Person; readonly browser: Browser };

const CHANGES: readonly Change[] = PEOPLE.flatMap((by) =>
  NAMES.flatMap((browser): Change[] => [
    { kind: 'on', by, browser, keys: 'first' },
    { kind: 'on', by, browser, keys: 'second' },
    { kind: 'off', by, browser },
  ]),
);

const ANSWERS = ['delivered', 'gone', 'refused', 'fails'] as const;

type Answer = (typeof ANSWERS)[number];

// What happens to the laptop before its push service answers.
const MEANWHILE: readonly (Change | null)[] = [
  null,
  { kind: 'on', by: 'ada', browser: 'laptop', keys: 'second' },
  { kind: 'on', by: 'bea', browser: 'laptop', keys: 'second' },
  { kind: 'off', by: 'ada', browser: 'laptop' },
];

// What becomes of the item. It is over when it is not in the inbox of its person any more, as they left or lost it, when they read it, when it is answered, or when it waits for somebody else, as the task was given to them. It is not when somebody read a question, which is known of the first who opens it, or when its title changes.
const ENDS = ['gone', 'read', 'answered', 'asks somebody else'] as const;
const FATES = [...ENDS, 'read for everybody', 'renamed'] as const;

interface Fate {
  readonly how: (typeof FATES)[number];
  // Before it goes out at all, or before it is tried again.
  readonly before: 'the first try' | 'the next try';
}

const ALL_FATES: readonly Fate[] = FATES.flatMap((how) =>
  (['the first try', 'the next try'] as const).map((before): Fate => ({
    how,
    before,
  })),
);

interface History {
  readonly changes: readonly Change[];
  readonly answers: Readonly<Record<Browser, Answer>>;
  readonly meanwhile: Change | null;
  readonly fate: Fate | null;
  // No VAPID key, or a workspace that was deleted before the notice went out.
  readonly without: 'key' | 'workspace' | null;
}

const DELIVERED = { laptop: 'delivered', phone: 'delivered' } as const;

const HISTORIES: readonly History[] = [
  ...sequences(CHANGES, 2).flatMap((changes) => [
    ...ANSWERS.flatMap((laptop) =>
      ANSWERS.flatMap((phone) =>
        MEANWHILE.map((meanwhile): History => ({
          changes,
          answers: { laptop, phone },
          meanwhile,
          fate: null,
          without: null,
        })),
      ),
    ),
    ...ALL_FATES.flatMap((fate) =>
      (['delivered', 'fails'] as const).map((phone): History => ({
        changes,
        answers: { laptop: 'fails', phone },
        meanwhile: null,
        fate,
        without: null,
      })),
    ),
    ...(['key', 'workspace'] as const).map((without): History => ({
      changes,
      answers: DELIVERED,
      meanwhile: null,
      fate: null,
      without,
    })),
  ]),
  ...sequences(CHANGES, 3)
    .filter(({ length }) => length === 3)
    .map((changes): History => ({
      changes,
      answers: DELIVERED,
      meanwhile: null,
      fate: null,
      without: null,
    })),
];

const says = (change: Change): string =>
  change.kind === 'on'
    ? `${change.by} turns on the ${change.browser}, ${change.keys} keys`
    : `${change.by} turns off the ${change.browser}`;

interface Held {
  readonly by: Person;
  readonly keys: Keys;
}

type Book = Readonly<Partial<Record<Browser, Held>>>;

const without = (book: Book, browser: Browser): Book =>
  Object.fromEntries(Object.entries(book).filter(([name]) => name !== browser));

const changed = (book: Book, change: Change): Book => {
  if (change.kind === 'on') {
    return { ...book, [change.browser]: { by: change.by, keys: change.keys } };
  }

  // Nobody turns off a browser that another person uses.
  return book[change.browser]?.by === change.by
    ? without(book, change.browser)
    : book;
};

const written = (book: Book): readonly string[] =>
  NAMES.flatMap((name) => {
    const held = book[name];

    return held ? [`${name} of ${held.by}, ${held.keys} keys`] : [];
  });

interface Expected {
  readonly pushed: readonly string[];
  readonly isTriedAgain: boolean;
  readonly triedAgain: readonly string[];
  readonly isTriedOnceMore: boolean;
  readonly left: readonly string[];
}

const expectedOf = (history: History): Expected => {
  const book = history.changes.reduce(changed, {});
  const own = NAMES.filter((name) => book[name]?.by === 'ada');

  const { fate } = history;
  const isOver = ENDS.some((how) => how === fate?.how);

  if (
    own.length === 0 ||
    history.without !== null ||
    (isOver && fate?.before === 'the first try')
  ) {
    return {
      pushed: [],
      isTriedAgain: false,
      triedAgain: [],
      isTriedOnceMore: false,
      left: written(book),
    };
  }

  const { answers, meanwhile } = history;
  const isAsked = (name: Browser): boolean =>
    own.includes(name) && meanwhile?.browser === name;
  const then = meanwhile && isAsked('laptop') ? changed(book, meanwhile) : book;
  // A push service speaks of the subscription that it was asked about, not of one made since.
  const left = own
    .filter(
      (name) =>
        answers[name] === 'gone' &&
        then[name]?.keys === book[name]?.keys &&
        then[name]?.by === 'ada',
    )
    .reduce(without, then);
  const failed = own.filter((name) => answers[name] === 'fails');

  return {
    pushed: own.map((name) => `${name}, ${book[name]?.keys} keys`),
    isTriedAgain: failed.length > 0,
    triedAgain: failed
      .filter((name) => !isOver && left[name]?.by === 'ada')
      .map((name) => `${name}, ${left[name]?.keys} keys`),
    isTriedOnceMore: false,
    left: written(left),
  };
};

const NOTICE = {
  workspaceId: 'ws_1',
  personId: 'ada',
  itemId: 'task_1:0',
  itemKind: 'task',
} as const;

const RENAMED = 'Which queue should run first?';

const PAYLOAD = {
  id: 'task_1:0',
  kind: 'task',
  title: 'Which queue?',
  body: 'The upload queue or the mail queue?',
  path: '/acme/task/task_1:0',
  at: '2026-11-08T10:00:00.000Z',
};

const saysOf = ({ fate }: History, at: Fate['before']) => ({
  ...PAYLOAD,
  title:
    fate?.how === 'renamed' &&
    (fate.before === 'the first try' || fate.before === at)
      ? RENAMED
      : PAYLOAD.title,
});

// As its table stores them: a find gives a copy, and a write needs the version it read.
class Subscriptions implements PushSubscriptionRepository {
  readonly #rows = new Map<string, PushSubscription>();

  private latest(of: PushSubscription): void {
    if (this.#rows.get(of.endpoint.url)?.version !== of.version) {
      throw new PushSubscriptionVersionConflictError();
    }
  }

  private static copyOf(row: PushSubscription, version: number) {
    const { endpoint, person, keys, createdAt, renewedAt } = row;

    return PushSubscription.rehydrate({
      endpoint,
      person,
      keys,
      createdAt,
      renewedAt,
      version,
    });
  }

  async find(
    endpoint: PushSubscription['endpoint'],
  ): Promise<PushSubscription | null> {
    const row = this.#rows.get(endpoint.url);

    return row ? Subscriptions.copyOf(row, row.version) : null;
  }

  async ofPerson(
    person: PushSubscription['person'],
  ): Promise<PushSubscription[]> {
    return [...this.#rows.values()]
      .filter((row) => row.person.equals(person))
      .map((row) => Subscriptions.copyOf(row, row.version));
  }

  async add(added: PushSubscription): Promise<void> {
    if (this.#rows.has(added.endpoint.url)) {
      throw new PushSubscriptionVersionConflictError();
    }
    this.#rows.set(added.endpoint.url, Subscriptions.copyOf(added, 0));
  }

  async save(saved: PushSubscription): Promise<void> {
    this.latest(saved);
    this.#rows.set(
      saved.endpoint.url,
      Subscriptions.copyOf(saved, saved.version + 1),
    );
  }

  async remove(removed: PushSubscription): Promise<void> {
    this.latest(removed);
    this.#rows.delete(removed.endpoint.url);
  }

  written(): readonly string[] {
    return NAMES.flatMap((name) => {
      const row = this.#rows.get(BROWSERS[name]);

      return row
        ? [`${name} of ${row.person.value}, ${keysNamed(row.keys)} keys`]
        : [];
    });
  }
}

const keysNamed = (keys: {
  readonly p256dh: string;
  readonly auth: string;
}): string =>
  Object.entries(KEYS).find(
    ([, each]) => each.p256dh === keys.p256dh && each.auth === keys.auth,
  )?.[0] ?? 'mixed';

const nameOf = (endpoint: string): string =>
  NAMES.find((name) => BROWSERS[name] === endpoint) ?? endpoint;

oracleProperty({
  id: 'notifications-pushes',
  law: {
    statement:
      'A notice goes to each browser on which its person has notifications on, once, sealed with the keys that the browser has now, and to no browser of anybody else. A browser belongs to whoever turned them on last, and only they can turn them off. A push service that says a browser is gone makes Spotlight forget it, but not one that was subscribed anew or taken over since it was asked. One that refuses keeps the browser and the notice is not tried again. One that fails does not keep the notice from the other browsers, and the notice is tried again for that browser alone. Before each try Spotlight looks at the item in the inbox of its person. If it is not there any more, is answered, or the person read it, nothing goes out and it is not tried again. A question that somebody read is read for everybody, which does not tell who saw it, so it still goes out. What goes out is the text that the item has then. Without a key of its own, or for a workspace that is no more, Spotlight pushes nothing.',
    authority:
      "arrival-deliveries.service.spec.ts: 'pushes to each browser of the person', 'forgets a browser whose push service says the subscription is gone', 'pushes to the other browsers when one push service fails, then fails to be tried again' and 'pushes nothing when this Spotlight has no VAPID key'; arrival-standing.spec.ts: 'tells a person of an item when it waits for them and they have not seen it'; inbox-notifications.e2e-spec.ts: 'keeps a browser subscription for its person only'. That whoever turned them on last has the browser, that one renewed meanwhile is kept, and what a refusal does, are the code's own.",
    limits:
      'Two people, two browsers and one notice, for one of them; up to three changes before it goes out, and one while the service of the laptop has not answered. It is tried again once. A server that stops after a push went out and before it notes that is not here: that browser gets the notice again. Who has the item in their inbox is given here, and notified-while-asked.e2e-spec.ts holds it. Which status of a push service means what is in vapid-web-push.spec.ts, retired push services are in arrival-deliveries.service.spec.ts, and the texts that are cut in notification-text.spec.ts.',
  },
  owns: [
    'src/contexts/notifications/application/services/push-receipts.service.ts#PushReceipts.without',
    'src/contexts/notifications/application/services/push-receipts.service.ts#PushReceipts.keep',
    'src/contexts/notifications/application/services/arrival-deliveries.service.ts#ArrivalDeliveries.pushed',
    'src/contexts/notifications/application/services/arrival-deliveries.service.ts#ArrivalDeliveries.pushedTo',
    'src/contexts/notifications/application/services/arrival-deliveries.service.ts#ArrivalDeliveries.forgotten',
    'src/contexts/notifications/domain/services/arrival-standing.ts#ArrivalStanding.asks',
    'src/contexts/notifications/domain/aggregates/push-subscription.aggregate.ts#PushSubscription.renewedFor',
    'src/contexts/notifications/application/commands/handlers/subscribe-to-push.handler.ts#SubscribeToPushHandler.execute',
    'src/contexts/notifications/application/commands/handlers/unsubscribe-from-push.handler.ts#UnsubscribeFromPushHandler.execute',
  ],
  histories: HISTORIES,
  label: ({ changes, answers, meanwhile, fate, without: missing }) =>
    [
      ...changes.map(says),
      `the laptop's service: ${answers.laptop}, the phone's: ${answers.phone}`,
      ...(meanwhile ? [`meanwhile ${says(meanwhile)}`] : []),
      ...(fate ? [`${fate.how} before ${fate.before}`] : []),
      ...(missing ? [`no ${missing}`] : []),
    ].join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const subscriptions = new Subscriptions();
    let now = START;
    const clock = {
      now: () => new Date((now += 1000)),
      sleep: async () => {},
    };
    const on = new SubscribeToPushHandler(subscriptions, clock);
    const off = new UnsubscribeFromPushHandler(subscriptions);
    const take = async (change: Change): Promise<void> => {
      const endpoint = BROWSERS[change.browser];

      if (change.kind === 'on') {
        const { p256dh, auth } = KEYS[change.keys];

        await on.execute(
          new SubscribeToPushCommand(change.by, endpoint, p256dh, auth),
        );
      } else {
        await off.execute(new UnsubscribeFromPushCommand(change.by, endpoint));
      }
    };
    const pushed: string[] = [];
    const said: unknown[] = [];
    const saidAgain: unknown[] = [];
    let isAgain = false;
    const send = async (
      target: WebPushTarget,
      payload: string,
    ): Promise<WebPushOutcome> => {
      const browser = nameOf(target.endpoint);

      pushed.push(`${browser}, ${keysNamed(target)} keys`);
      (isAgain ? saidAgain : said).push(JSON.parse(payload));

      if (isAgain) {
        return 'delivered';
      }

      if (browser === 'laptop' && history.meanwhile) {
        await take(history.meanwhile);
      }

      const answer = history.answers[browser === 'laptop' ? 'laptop' : 'phone'];

      if (answer === 'fails') {
        throw new Error('The push service answered 503');
      }

      return answer;
    };

    for (const change of history.changes) {
      await take(change);
    }

    const deliveries = new ArrivalDeliveries(
      partial({}),
      { publicKey: history.without === 'key' ? null : 'key', send },
      subscriptions,
      new PushReceipts(new InMemoryEffects(), new EveryScope()),
      partial<MemberInboxesPort>({
        itemOf: async ({ workspaceId, personId, kind, id }) => {
          const { fate } = history;
          const how =
            fate && (isAgain || fate.before === 'the first try')
              ? fate.how
              : null;

          return `${workspaceId} ${personId} ${kind} ${id}` ===
            'ws_1 ada task task_1:0' && how !== 'gone'
            ? {
                kind,
                id,
                teamId: 'team_1',
                title: how === 'renamed' ? RENAMED : PAYLOAD.title,
                summary: 'The upload queue\nor the mail queue?',
                unread: how === null || how === 'renamed' || how === 'answered',
                seenByThem: how === 'read',
                waitsForThem:
                  how !== 'answered' && how !== 'asks somebody else',
                openedAt: null,
                askedAt: new Date(Date.parse(PAYLOAD.at) - 60_000),
                toldAt: new Date(PAYLOAD.at),
                movedAt: new Date(PAYLOAD.at),
                standsIn: false,
              }
            : null;
        },
      }),
      partial<WorkspaceReaderPort>({
        slugOf: async (id) =>
          id.value === 'ws_1' && history.without !== 'workspace'
            ? 'acme'
            : null,
      }),
      { pathTo: (slug, kind, id) => `/${slug}/${kind}/${id}` },
      partial<LoggerPort>({
        info: () => {},
        warn: () => {},
        error: () => {},
      }),
    );
    const failed = await deliveries.pushed(NOTICE).then(
      () => false,
      () => true,
    );

    observe('pushed', [...pushed].sort());
    observe('isTriedAgain', failed);
    observe('left', subscriptions.written());

    pushed.length = 0;
    isAgain = true;

    observe(
      'isTriedOnceMore',
      failed &&
        (await deliveries.pushed(NOTICE).then(
          () => false,
          () => true,
        )),
    );

    observe('triedAgain', [...pushed].sort());
    observe('said', said);
    observe('saidAgain', saidAgain);
  }),
  check: (history, observations, expected: Expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pushed',
      'each browser of the person, once, and no other',
      seen(observations, 'pushed'),
      expected.pushed,
    ) ??
    differs(
      'isTriedAgain',
      'tried again only where a push service failed',
      seen(observations, 'isTriedAgain'),
      expected.isTriedAgain,
    ) ??
    differs(
      'left',
      'the browsers that Spotlight keeps',
      seen(observations, 'left'),
      expected.left,
    ) ??
    differs(
      'triedAgain',
      'only the browser that did not get it gets it now',
      seen(observations, 'triedAgain'),
      expected.triedAgain,
    ) ??
    differs(
      'isTriedOnceMore',
      'a notice that went out, or is over, is not tried once more',
      seen(observations, 'isTriedOnceMore'),
      expected.isTriedOnceMore,
    ) ??
    differs(
      'said',
      'each push says what the item says then',
      seen(observations, 'said'),
      expected.pushed.map(() => saysOf(history, 'the first try')),
    ) ??
    differs(
      'saidAgain',
      'each push says what the item says then',
      seen(observations, 'saidAgain'),
      expected.triedAgain.map(() => saysOf(history, 'the next try')),
    ) ??
    pass,
  calibrations: [
    {
      name: 'the browser that has the notice gets it again',
      law: 'only the browser that did not get it gets it now',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ changes, answers, fate }) =>
            changes.map(says).join('; ') ===
              'ada turns on the laptop, first keys; ada turns on the phone, first keys' &&
            answers.laptop === 'fails' &&
            answers.phone === 'delivered' &&
            fate === null,
        ),
      },
      corrupt: saying('triedAgain', [
        'laptop, first keys',
        'phone, first keys',
      ]),
    },
    {
      name: 'a browser that somebody else uses now gets the notice',
      law: 'each browser of the person, once, and no other',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ changes }) =>
            changes.map(says).join('; ') ===
            'ada turns on the laptop, first keys; bea turns on the laptop, first keys',
        ),
      },
      corrupt: saying('pushed', ['laptop, first keys']),
    },
    {
      name: 'a browser that is gone is kept',
      law: 'the browsers that Spotlight keeps',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ changes, answers, meanwhile }) =>
            changes.map(says).join() ===
              'ada turns on the laptop, first keys' &&
            answers.laptop === 'gone' &&
            meanwhile === null,
        ),
      },
      corrupt: saying('left', ['laptop of ada, first keys']),
    },
    {
      name: 'somebody who answered the question gets it once more',
      law: 'only the browser that did not get it gets it now',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ changes, fate }) =>
            changes.map(says).join() ===
              'ada turns on the laptop, first keys' &&
            fate?.how === 'answered' &&
            fate.before === 'the next try',
        ),
      },
      corrupt: saying('triedAgain', ['laptop, first keys']),
    },
  ],
});
