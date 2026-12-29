// Whom Spotlight tells about what comes into their inbox, and how often, whatever happens to the servers that count it.
//
//   a question asks; it asks again                   // → each person of the team is told twice
//   a question asks; ada opens it; something else     // → told once
//   a question asks; ada opens it before it is counted // → only bea is told
//   an old task is handed to ada                     // → ada is told, however old it is
//   ada leaves; a question asks                      // → only bea is told
//   a question asks; its server stops as it counts   // → told once, half an hour later
//   a question asks; it asks again on a server whose clock is behind // → told twice
//   a question asks; it settles as its count is read // → told: the count had read it before
//   a question asks; ada opens it; something fails below it // → each person of the team is told again
//   a question asks; a message comes; a server of the last version counts // → told once
import type { ArrivalRecounts } from '@notifications/application/services/arrival-recounts.service';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type {
  MemberInbox,
  MemberInboxItem,
} from '@work/application/ports/member-inboxes.port';

import { ArrivalsInMemory, type Told, WORKSPACE } from './arrivals-in-memory';
import { noting, saying, seen, sequences } from './histories';

const START = Date.UTC(2026, 10, 8, 10);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const TEAM = TeamId.of('team_1');

const CHANGES = [
  'a question asks',
  'ada opens the question',
  'the question comes back unopened',
  'something fails below the question',
  'the question settles',
  'the question asks with an earlier time',
  'an old task is handed to ada',
  'the old task is handed to bea',
  'a notice to the admins',
  'bea becomes an admin',
  'ada leaves',
  'ada comes back',
  'something else happens',
  'a quiet quarter of an hour',
  'an old question falls to the team',
  'the fallen question asks again',
  'something fails below the fallen question',
  'its assignee is back',
  'the fallen question is handed to bea',
] as const;

type Change = (typeof CHANGES)[number];

// The changes that bring something, after which Spotlight counts what is in the inboxes.
const COUNTED: readonly (Change | MixedChange)[] = [
  'an old question asks ada',
  'the question gets a message',
  'the question is handed to bea',
  'the question comes back unopened',
  'something fails below the question',
  'a question asks',
  'the question asks with an earlier time',
  'an old task is handed to ada',
  'the old task is handed to bea',
  'a notice to the admins',
  'something else happens',
  'the fallen question asks again',
  'something fails below the fallen question',
  'the fallen question is handed to bea',
];

// What happens in the days in which servers of the last version still count.
const MIXED = [
  'a question asks',
  'an old question asks ada',
  'the question gets a message',
  'ada opens the question',
  'the question comes back unopened',
  'something fails below the question',
  'the question is handed to bea',
  'something else happens',
  'a quiet quarter of an hour',
] as const satisfies readonly (Change | MixedChange)[];

type MixedChange =
  | 'an old question asks ada'
  | 'the question gets a message'
  | 'the question is handed to bea';

const TROUBLES = [
  'both servers hear of it',
  'its count cannot read the inboxes',
  'its count cannot read the inboxes twice',
  'its server stops as it counts',
  'its server is so slow that another one counts before it ends',
  'the next change comes as it is counted',
] as const;

type Trouble = (typeof TROUBLES)[number];

interface History {
  readonly isCountedBefore: boolean;
  readonly changes: readonly (Change | MixedChange)[];
  // The changes that a server of the last version hears of, and whether it also counts what they brought.
  readonly byLastVersion?: {
    readonly at: readonly number[];
    readonly counts: boolean;
  };
  readonly trouble: { readonly at: number; readonly is: Trouble } | null;
  // How far the clock of the second server is ahead. The two take turns.
  readonly ahead: number;
}

// More than lies between two changes, so that what comes later can say an earlier time.
const AHEAD = 150 * SECOND;

const asOf = (now: number, server: number, ahead: number): number =>
  server === 0 ? now : now + ahead;

const PEOPLE = ['ada', 'bea'] as const;

type Person = (typeof PEOPLE)[number];

interface Item {
  readonly id: 'question' | 'old task' | 'notice' | 'fallen question';
  readonly askedAt: number;
  // When something new failed below it since it asked.
  readonly failedAt?: number;
  readonly to: readonly Person[];
  readonly openedBy: readonly Person[];
  readonly openedAt?: number;
  // When anything last happened to it, where that is not when it asked.
  readonly movedAt?: number;
  // It is asked of the team because who has its task cannot act.
  readonly isFallen?: boolean;
}

interface World {
  readonly isAway: boolean;
  readonly admins: readonly Person[];
  readonly items: readonly Item[];
}

const BEGUN: World = { isAway: false, admins: ['ada'], items: [] };

const toldAtOf = ({ askedAt, failedAt }: Item): number => failedAt ?? askedAt;

const movedAtOf = (item: Item): number =>
  Math.max(toldAtOf(item), item.askedAt, item.movedAt ?? 0);

// Something new to tell, and nobody has opened the item since.
const failingBelow = (world: World, id: Item['id'], now: number): World => ({
  ...world,
  items: world.items.map((each) =>
    each.id === id
      ? { ...each, failedAt: now, openedBy: [], openedAt: undefined }
      : each,
  ),
});

const having = (world: World, item: Item): World => ({
  ...world,
  items: [...world.items.filter(({ id }) => id !== item.id), item],
});

const oldTask = (to: Person): Item => ({
  id: 'old task',
  askedAt: START - 120 * MINUTE,
  to: [to],
  openedBy: [],
});

const changed = (
  world: World,
  change: Change | MixedChange,
  now: number,
): World => {
  switch (change) {
    case 'a question asks':
      return having(world, {
        id: 'question',
        askedAt: now,
        to: PEOPLE,
        openedBy: [],
      });
    case 'ada opens the question':
      return {
        ...world,
        items: world.items.map((each) =>
          each.id === 'question' && !world.isAway
            ? { ...each, openedBy: ['ada'], openedAt: each.openedAt ?? now }
            : each,
        ),
      };
    case 'something fails below the question':
      return failingBelow(world, 'question', now);
    case 'something fails below the fallen question':
      return failingBelow(world, 'fallen question', now);
    // As a failure does that happens again: it asks since the same time, and nobody has opened it.
    case 'the question comes back unopened':
      return {
        ...world,
        items: world.items.map((each) =>
          each.id === 'question'
            ? { ...each, openedBy: [], openedAt: undefined }
            : each,
        ),
      };
    case 'the question settles':
      return {
        ...world,
        items: world.items.filter(({ id }) => id !== 'question'),
      };
    case 'the question asks with an earlier time':
      return having(world, {
        id: 'question',
        askedAt: START - 5 * MINUTE,
        to: PEOPLE,
        openedBy: [],
      });
    case 'an old question asks ada':
      return having(world, {
        id: 'question',
        askedAt: START - 60 * MINUTE,
        to: ['ada'],
        openedBy: [],
      });
    // A message asks nothing, and nobody has opened the question by it.
    case 'the question gets a message':
      return {
        ...world,
        items: world.items.map((each) =>
          each.id === 'question' ? { ...each, movedAt: now } : each,
        ),
      };
    case 'the question is handed to bea':
      return {
        ...world,
        items: world.items.map((each) =>
          each.id === 'question' ? { ...each, to: ['bea'] } : each,
        ),
      };
    case 'an old task is handed to ada':
      return having(world, oldTask('ada'));
    case 'the old task is handed to bea':
      return having(world, oldTask('bea'));
    case 'a notice to the admins':
      return having(world, {
        id: 'notice',
        askedAt: now,
        to: PEOPLE,
        openedBy: [],
      });
    case 'an old question falls to the team':
      return having(world, {
        id: 'fallen question',
        askedAt: START - 120 * MINUTE,
        to: PEOPLE,
        openedBy: [],
        isFallen: true,
      });
    // Nobody else hears of it while its assignee is there to answer.
    case 'the fallen question asks again':
      return {
        ...world,
        items: world.items.map((each) =>
          each.id === 'fallen question'
            ? { ...each, askedAt: now, failedAt: undefined }
            : each,
        ),
      };
    case 'its assignee is back':
      return {
        ...world,
        items: world.items.filter(({ id }) => id !== 'fallen question'),
      };
    case 'the fallen question is handed to bea':
      return {
        ...world,
        items: world.items.map((each) =>
          each.id === 'fallen question'
            ? { ...each, to: ['bea'], isFallen: false }
            : each,
        ),
      };
    case 'bea becomes an admin':
      return { ...world, admins: PEOPLE };
    case 'ada leaves':
      return { ...world, isAway: true };
    case 'ada comes back':
      return { ...world, isAway: false };
    case 'something else happens':
    case 'a quiet quarter of an hour':
      return world;
  }
};

const waitFor = (change: Change | MixedChange): number =>
  change === 'a quiet quarter of an hour' ? 15 * MINUTE : MINUTE;

const here = (world: World): readonly Person[] =>
  PEOPLE.filter((each) => each !== 'ada' || !world.isAway);

const isShown = (world: World, item: Item, person: Person): boolean =>
  here(world).includes(person) &&
  item.to.includes(person) &&
  (item.id !== 'notice' || world.admins.includes(person));

const canMeet = (
  trouble: Trouble,
  changes: readonly (Change | MixedChange)[],
  at: number,
): boolean =>
  trouble !== 'the next change comes as it is counted' ||
  (at + 1 < changes.length && changes[at + 1] !== 'a quiet quarter of an hour');

// The question is noted as opened.
const COUNTED_OPENED = [
  'a question asks',
  'ada opens the question',
  'something else happens',
] as const satisfies readonly Change[];

// Each way in which a server of the last version can take some of the changes that are counted.
const sharesOf = (
  changes: readonly (Change | MixedChange)[],
): readonly (readonly number[])[] =>
  changes
    .reduce<readonly (readonly number[])[]>(
      (shares, change, at) =>
        COUNTED.includes(change)
          ? shares.flatMap((each) => [each, [...each, at]])
          : shares,
      [[]],
    )
    .filter((each) => each.length > 0);

// What an old question does that nobody can answer any more but the team.
const FALLING: readonly Change[] = [
  'an old question falls to the team',
  'the fallen question asks again',
  'something fails below the fallen question',
  'its assignee is back',
  'the fallen question is handed to bea',
  'ada leaves',
  'ada comes back',
  'something else happens',
  'a quiet quarter of an hour',
];

const OTHERS = CHANGES.filter((each) => !FALLING.slice(0, 5).includes(each));

const HISTORIES: readonly History[] = [
  ...[true, false].flatMap((counts) =>
    [
      ...sequences(MIXED, counts ? 4 : 3),
      ...sequences(MIXED, 2).map((then) => [...COUNTED_OPENED, ...then]),
    ].flatMap((changes) =>
      sharesOf(changes).map((at) => ({
        isCountedBefore: true,
        changes,
        byLastVersion: { at, counts },
        trouble: null,
        ahead: 0,
      })),
    ),
  ),
  ...[true, false].flatMap((isCountedBefore) =>
    sequences(FALLING, 4)
      .filter((changes) =>
        changes.includes('an old question falls to the team'),
      )
      .map((changes) => ({
        isCountedBefore,
        changes,
        trouble: null,
        ahead: 0,
      })),
  ),
  ...sequences(OTHERS, 4).map((changes) => ({
    isCountedBefore: true,
    changes,
    trouble: null,
    ahead: 0,
  })),
  ...sequences(OTHERS, 3).flatMap((changes) =>
    [AHEAD, -AHEAD].flatMap((ahead): History[] => [
      { isCountedBefore: true, changes, trouble: null, ahead },
      ...changes.flatMap((change, at) =>
        COUNTED.includes(change)
          ? (
              [
                'both servers hear of it',
                'the next change comes as it is counted',
              ] as const
            )
              .filter((is) => canMeet(is, changes, at))
              .map((is) => ({
                isCountedBefore: true,
                changes,
                trouble: { at, is },
                ahead,
              }))
          : [],
      ),
    ]),
  ),
  ...sequences(OTHERS, 3).flatMap((changes): History[] => [
    { isCountedBefore: false, changes, trouble: null, ahead: 0 },
    ...changes.flatMap((change, at) =>
      COUNTED.includes(change)
        ? TROUBLES.filter((is) => canMeet(is, changes, at)).map((is) => ({
            isCountedBefore: true,
            changes,
            trouble: { at, is },
            ahead: 0,
          }))
        : [],
    ),
  ]),
];

// One arrival as somebody hears of it: at which second, who, of what, and when it asked.
const heard = (
  at: number,
  person: string,
  item: string,
  askedAt: number,
): string =>
  `${Math.floor((at - START) / SECOND)}s: ${person} of the ${item} of ${Math.floor((askedAt - START) / SECOND)}s`;

// A count and a retry begin some milliseconds after the moment they are due.
const SLIGHTLY = 5;

const RETRY_MS = 30 * SECOND;
const LEASE_MS = 30 * MINUTE;
const NEW_FOR_MS = 10 * MINUTE;

// What each person hears, from what the inboxes held each time that somebody counted them.
class Arrivals {
  readonly heard: string[] = [];
  #world = BEGUN;
  // Whom an item was shown in silence, since they were not to be told.
  #untold: ReadonlySet<string> = new Set();
  #before: { readonly world: World } | null = null;
  #waits: { at: number; tries: number } | null = null;
  #failing = 0;
  #isStopping = false;
  #meanwhile: Change | MixedChange | null = null;

  constructor(private readonly ahead: number) {}

  take(change: Change | MixedChange, now: number, by: number): void {
    this.#world = changed(this.#world, change, asOf(now, by, this.ahead));

    if (COUNTED.includes(change)) {
      this.#waits ??= { at: now, tries: 0 };
    }
  }

  meet(trouble: Trouble, next: Change | MixedChange | null): void {
    this.#failing =
      trouble === 'its count cannot read the inboxes'
        ? 1
        : trouble === 'its count cannot read the inboxes twice'
          ? 2
          : 0;
    // What a slow server read long ago changes nothing once another one has counted.
    this.#isStopping =
      trouble === 'its server stops as it counts' ||
      trouble ===
        'its server is so slow that another one counts before it ends';
    this.#meanwhile =
      trouble === 'the next change comes as it is counted' ? next : null;
  }

  until(now: number): void {
    while (this.#waits && this.#waits.at <= now) {
      this.tried(this.#waits);
    }
  }

  private tried(waits: { at: number; tries: number }): void {
    const { at } = waits;
    const tries = waits.tries + 1;

    if (this.#failing > 0) {
      this.#failing -= 1;
      this.#waits = {
        at: at + RETRY_MS * 2 ** (tries - 1) + SLIGHTLY,
        tries,
      };
      return;
    }

    if (this.#isStopping) {
      this.#isStopping = false;
      this.#waits = { at: at + LEASE_MS + SLIGHTLY, tries };
      return;
    }

    const read = this.#world;
    const meanwhile = this.#meanwhile;

    this.#meanwhile = null;
    this.#waits = null;

    if (meanwhile) {
      this.take(meanwhile, at + SECOND, 1);
    }

    this.count(read, at, meanwhile ? at + SECOND : at);
  }

  private count(world: World, readAt: number, at: number): void {
    const before = this.#before?.world ?? null;
    const untold = new Set<string>();

    for (const person of here(world)) {
      for (const item of world.items) {
        const asksThem =
          isShown(world, item, person) && !item.openedBy.includes(person);
        const last = before?.items.find(({ id }) => id === item.id);
        const waitedBefore =
          before && last && isShown(before, last, person)
            ? !last.openedBy.includes(person)
            : false;
        // Whose inbox was counted before without it. Somebody new hears only of what just came in.
        const wasWatched =
          before !== null &&
          here(before).includes(person) &&
          (item.id !== 'notice' || before.admins.includes(person));
        const key = `${person} ${item.id}`;
        const wasNoted = waitedBefore && !this.#untold.has(key);
        const isNews =
          wasNoted && last
            ? toldAtOf(item) !== toldAtOf(last) ||
              (last.openedBy.length > 0 && item.openedBy.length === 0)
            : (wasWatched && item.isFallen !== true) ||
              readAt - toldAtOf(item) < NEW_FOR_MS;

        if (asksThem && isNews) {
          this.heard.push(heard(at, person, item.id, toldAtOf(item)));
        } else if (asksThem && item.isFallen === true && !wasNoted) {
          untold.add(key);
        }
      }
    }

    this.#untold = untold;
    this.#before = { world };
  }
}

// What a ledger holds of one item for one person.
interface Noted {
  // Unknown once a server of the last version wrote it.
  readonly toldAt: number | null;
  readonly movedAt: number;
}

// What each person hears while servers of two versions count in turn. Both people were counted before, and stay.
const heardWithLastVersion = (
  changes: History['changes'],
  { at: shares, counts }: NonNullable<History['byLastVersion']>,
): readonly string[] => {
  const told: string[] = [];
  let world = BEGUN;
  let now = START;
  // A server of the last version knows only of what nobody had opened.
  let unopened = new Map<string, Noted>();
  let opened = new Map<string, Noted>();
  let countedByIt: number | null = null;

  for (const [at, change] of changes.entries()) {
    now += waitFor(change);
    world = changed(world, change, now);

    if (!COUNTED.includes(change)) {
      continue;
    }

    const shown = PEOPLE.flatMap((person) =>
      world.items
        .filter((item) => isShown(world, item, person))
        .map((item) => ({
          person,
          item,
          key: `${person} ${item.id}`,
          movedAt: movedAtOf(item),
        })),
    );

    if (shares.includes(at)) {
      unopened = new Map(
        [...unopened].map(([key, { movedAt }]) => [
          key,
          { toldAt: null, movedAt },
        ]),
      );
    }

    if (shares.includes(at) && counts) {
      const unread = shown.filter(({ item }) => item.openedBy.length === 0);

      for (const { person, item, key, movedAt } of unread) {
        const last = unopened.get(key);

        if (!last || movedAt > last.movedAt) {
          told.push(heard(now, person, item.id, movedAt));
        }
      }

      unopened = new Map(
        unread.map(({ key, movedAt }) => [key, { toldAt: null, movedAt }]),
      );
      countedByIt = now;
      continue;
    }

    const asked = shown.filter(
      ({ item, person }) => !item.openedBy.includes(person),
    );

    for (const { person, item, key } of asked) {
      const isOpened = item.openedBy.length > 0;
      const last = unopened.get(key) ?? opened.get(key);
      const isNews = last
        ? (!unopened.has(key) && !isOpened) ||
          (last.toldAt === null
            ? toldAtOf(item) > last.movedAt
            : toldAtOf(item) !== last.toldAt)
        : // Whether it told of what was opened before it counted is not known. What was new then is rather told twice.
          countedByIt === null ||
          (item.openedAt ?? Number.POSITIVE_INFINITY) > countedByIt ||
          countedByIt - toldAtOf(item) < NEW_FOR_MS;

      if (isNews) {
        told.push(heard(now, person, item.id, toldAtOf(item)));
      }
    }

    const notedWhere = (isOpened: boolean): Map<string, Noted> =>
      new Map(
        asked
          .filter(({ item }) => item.openedBy.length > 0 === isOpened)
          .map(({ key, item, movedAt }) => [
            key,
            { toldAt: toldAtOf(item), movedAt },
          ]),
      );

    unopened = notedWhere(false);
    opened = notedWhere(true);
    countedByIt = null;
  }

  return told.sort();
};

const everHeard = ({
  isCountedBefore,
  changes,
  byLastVersion,
  trouble,
  ahead,
}: History): readonly string[] => {
  if (byLastVersion) {
    return heardWithLastVersion(changes, byLastVersion);
  }

  const arrivals = new Arrivals(ahead);
  let now = START;

  if (isCountedBefore) {
    arrivals.take('something else happens', now, 0);
    arrivals.until(now);
  }

  for (let at = 0; at < changes.length; at += 1) {
    now += waitFor(changes[at]);
    arrivals.until(now);
    arrivals.take(changes[at], now, at % 2);

    if (trouble?.at === at) {
      arrivals.meet(trouble.is, changes[at + 1] ?? null);

      if (trouble.is === 'the next change comes as it is counted') {
        at += 1;
      }
    }

    arrivals.until(now);
  }

  arrivals.until(Number.POSITIVE_INFINITY);

  return [...arrivals.heard].sort();
};

const SUMMARY = {
  question: 'Which queue should I drain?',
  'old task': null,
  notice: 'The pass rate fell.',
  'fallen question': 'Which region is it?',
} as const;

const itemIn = (item: Item, person: Person): MemberInboxItem => ({
  kind: item.id === 'notice' ? 'notice' : 'task',
  id: item.id,
  teamId: item.id === 'notice' ? null : TEAM.value,
  title: `The ${item.id}`,
  summary: SUMMARY[item.id],
  unread: item.openedBy.length === 0,
  openedAt: item.openedAt === undefined ? null : new Date(item.openedAt),
  seenByThem: item.openedBy.includes(person),
  waitsForThem: true,
  askedAt: new Date(item.askedAt),
  toldAt: new Date(toldAtOf(item)),
  movedAt: new Date(movedAtOf(item)),
  standsIn: item.isFallen === true,
});

const inboxesIn = (world: World): readonly MemberInbox[] =>
  here(world).map((person) => ({
    personId: person,
    teamsSeen: [TEAM.value],
    isAdmin: world.admins.includes(person),
    items: world.items
      .filter((each) => isShown(world, each, person))
      .map((each) => itemIn(each, person)),
  }));

const isWhole = ({ event }: Told): boolean => {
  const { itemId } = event;
  const isNotice = itemId === 'notice';

  return (
    event.workspaceId.value === WORKSPACE &&
    event.itemKind === (isNotice ? 'notice' : 'task') &&
    (event.teamId?.value ?? null) === (isNotice ? null : TEAM.value) &&
    event.title === `The ${itemId}` &&
    Object.entries(SUMMARY).some(
      ([id, summary]) => id === itemId && summary === event.summary,
    )
  );
};

// More than any trouble here takes.
const MOST_READS = 20;

// The servers that count, with one trouble on the way.
class Servers {
  readonly arrivals = new ArrivalsInMemory(START, () => this.read());
  #world = BEGUN;
  #servers: ArrivalRecounts[];
  #counting: ArrivalRecounts | null = null;
  #reads = 0;
  #failing = 0;
  #isStopping = false;
  #isSlow = false;
  #stopped: (() => void) | null = null;
  #ends: (() => Promise<void>) | null = null;
  #meanwhile: Change | MixedChange | null = null;

  constructor(private readonly ahead: number) {
    this.#servers = [this.arrivals.server(), this.arrivals.server(ahead)];
  }

  // The first of them asks, and each of them hears of it.
  async take(
    change: Change | MixedChange,
    by: readonly number[],
  ): Promise<void> {
    this.#world = changed(
      this.#world,
      change,
      asOf(this.second(), by[0], this.ahead),
    );

    if (COUNTED.includes(change)) {
      await Promise.all(
        by.map((each) =>
          this.#servers[each].requested(WorkspaceId.of(WORKSPACE)),
        ),
      );
    }
  }

  async takenByLastVersion(
    change: Change | MixedChange,
    counts: boolean,
  ): Promise<void> {
    this.#world = changed(this.#world, change, this.second());

    this.arrivals.requestedByLastVersion();

    if (counts) {
      await this.arrivals.countedByLastVersion();
    }
  }

  meet(trouble: Trouble, next: Change | MixedChange | null): void {
    this.#failing =
      trouble === 'its count cannot read the inboxes'
        ? 1
        : trouble === 'its count cannot read the inboxes twice'
          ? 2
          : 0;
    this.#isStopping = trouble === 'its server stops as it counts';
    this.#isSlow =
      trouble ===
      'its server is so slow that another one counts before it ends';
    this.#meanwhile =
      trouble === 'the next change comes as it is counted' ? next : null;
  }

  async until(now: number, by: readonly number[]): Promise<void> {
    for (;;) {
      const due = this.arrivals.dueAt;

      if (due === null || due > now + SLIGHTLY * 10) {
        this.arrivals.clockTo(now);
        return;
      }

      this.arrivals.clockTo(due);
      await Promise.all(by.map((each) => this.counted(each)));
    }
  }

  private second(): number {
    return Math.floor(this.arrivals.now / SECOND) * SECOND;
  }

  private async counted(by: number): Promise<void> {
    const server = this.#servers[by];
    const stopped = new Promise<'stopped'>((resolve) => {
      this.#stopped = () => {
        resolve('stopped');
      };
    });

    const slow = this.#ends;

    this.#counting = server;

    await server.processDue();

    if ((await Promise.race([server.idle(), stopped])) === 'stopped') {
      this.#servers[by] = this.arrivals.server(asOf(0, by, this.ahead));
      return;
    }

    if (slow) {
      this.#ends = null;
      await slow();
    }
  }

  private async read(): Promise<readonly MemberInbox[]> {
    this.#reads += 1;

    if (this.#reads > MOST_READS) {
      throw new Error('it counts without an end');
    }

    if (this.#failing > 0) {
      this.#failing -= 1;
      throw new Error('the database does not answer');
    }

    if (this.#isStopping) {
      this.#isStopping = false;
      this.#stopped?.();
      return new Promise(() => {});
    }

    const read = inboxesIn(this.#world);

    if (this.#isSlow) {
      this.#isSlow = false;
      return new Promise((resolve) => {
        const server = this.#counting;

        this.#ends = async () => {
          resolve(read);
          await server?.idle();
        };
        this.#stopped?.();
      });
    }

    const meanwhile = this.#meanwhile;

    this.#meanwhile = null;

    if (meanwhile) {
      this.arrivals.clockTo(this.second() + SECOND);
      await this.take(meanwhile, [1]);
    }

    return read;
  }
}

oracleProperty({
  id: 'notifications-arrivals',
  law: {
    statement:
      'Each time that something comes into the inboxes of a workspace, Spotlight counts what is in them. A person hears once of each item that waits for them and that they have not opened, and once more each time that it asks again or something new fails below it, whether or not the inboxes were counted in between. That somebody else opened it first holds nothing back. A failure that happens again after a count found it opened is told again to everybody it waits for. They hear of an item that was handed to them however old it is. An item that asks them only because its assignee cannot act is told only if it asked or something new failed below it in the last ten minutes, and again each time that either happens. Somebody who is given its task later, and was not told of it, is told then. A person whose inbox was not counted before, since they are new, came back or just became an admin, hears only of what asked or failed in the last ten minutes. Nobody hears of what they opened, of what settled before it was counted, of what is not theirs, or of anything that comes in after they left. None of this changes when the clock of one server is ahead of or behind that of another, when two servers hear of the same thing, when a count cannot read the inboxes, when its server stops, when a slow server ends its count after another one has counted, or when something else comes in as it reads: what came in is told once, by a later count. While servers of the last version still count, such a server tells of what nobody has opened, once more each time that something moves it, and a message moves it too. It does not count as new again for the servers after it, whichever they are. What such a server did not tell because somebody had opened it, the next server of this version tells, unless it was opened before that count and had asked more than ten minutes before it.',
    authority:
      "arrival-ledger.aggregate.spec.ts: 'takes a silent baseline of a person it sees for the first time, except items that just came in', 'announces any new item to a person it already ledgers, however old the item is', 'announces an item once, however often it is read', 'announces an item again when it asks again', 'stays silent about an old item that asks a person only because its assignee cannot act', 'announces such an item when it asked a moment ago, or asks again', 'announces such an item to whoever is given its task, however old it is', 'takes a count that began later on a server whose clock is behind', 'does not announce an item that asks the person nothing', 'announces a question that a colleague opened before it was counted, once', 'announces a failure again that comes back after somebody opened it', 'announces it once, below a question that nobody had opened', 'announces it to the team that stands in for the assignee of an old question', 'leaves a due recount when one was asked for after the count began, whatever the clocks say', 'ignores a second count that began from the same version' and 'announces a notice about the whole workspace to an admin it already ledgers as one, however old it is'. When a count is tried again is from pending-job.vo.ts. How servers of two versions count one ledger is from last-version-counts.ts and last-version-rows.ts. That an item which left somebody and comes back is told again is the code's own.",
    limits:
      'One workspace, one team, two people and four items, up to four changes, or three with one trouble. Changes are a minute apart, or a quarter of an hour. Clocks are at most two and a half minutes apart, in histories of up to three changes without a failed count: a retry, and what counts as the last ten minutes, still go by the clock of the server that looks. An item that asks again at the very time, by its clock, at which it asked before is not here. An item exactly ten minutes old, a count given up after four tries, somebody on more than one team and a deleted workspace are not here. Which failure is new comes from the inbox too; work-questions-read.oracle.test.mts works it out. For whom an item waits, and who opened it first, is taken from the inbox, which inbox-readings.e2e-spec.mts holds. That a second person opened a question is not stored, so they can hear of it. The version between, whose servers note when an item asked but no failure below it, is not here: only arrival-ledger.aggregate.spec.ts, last-version-rows.spec.ts and arrival-ledgers-of-two-versions.e2e-spec.ts hold what follows its counts, from rows as it leaves them. A server of the version before that is a copy of its rules, in last-version-arrivals.ts, and counts at once, without a trouble and with the same clock. Its histories hold one question and two people who stay. Reaching the browser is in notifications-pushes.oracle.test.mts.',
  },
  owns: [
    'src/contexts/notifications/domain/aggregates/arrival-ledger.aggregate.ts#ArrivalLedger.sighted',
    'src/contexts/notifications/domain/aggregates/arrival-ledger.aggregate.ts#ArrivalLedger.recountRequested',
    'src/contexts/notifications/domain/aggregates/arrival-ledger.aggregate.ts#ArrivalLedger.isFresh',
    'src/contexts/notifications/application/services/arrival-recounts.service.ts#ArrivalRecounts.requested',
    'src/contexts/notifications/application/services/arrival-recounts.service.ts#ArrivalRecounts.recounted',
    'src/contexts/notifications/domain/value-objects/inbox-sighting.vo.ts#watcherKeysOf',
    'src/contexts/notifications/domain/services/last-version-counts.ts#LastVersionCounts.hasAskedSince',
    'src/contexts/notifications/domain/services/last-version-counts.ts#LastVersionCounts.mayHaveForgotten',
    'src/contexts/notifications/infrastructure/persistence/drizzle/last-version-rows.ts#announcedIn',
    'src/contexts/notifications/infrastructure/persistence/drizzle/last-version-rows.ts#announcedColumnsOf',
  ],
  histories: HISTORIES,
  label: ({ isCountedBefore, changes, byLastVersion, trouble, ahead }) =>
    `${isCountedBefore ? '' : 'never counted before; '}${ahead === 0 ? '' : `the clock of the second server is ${ahead / SECOND}s ahead; `}${
      changes
        .map((each, at) =>
          trouble?.at === at
            ? `${each} (${trouble.is})`
            : byLastVersion?.at.includes(at)
              ? `${each} (a server of the last version ${byLastVersion.counts ? 'counts' : 'hears of it'})`
              : each,
        )
        .join('; ') || 'nothing happens'
    }`,
  model: everHeard,
  driver: noting(
    async (
      { isCountedBefore, changes, byLastVersion, trouble, ahead },
      observe,
    ) => {
      const servers = new Servers(ahead);
      let now = START;

      if (isCountedBefore) {
        await servers.take('something else happens', [0]);
        await servers.until(now, [0]);
      }

      for (let at = 0; at < changes.length; at += 1) {
        now += waitFor(changes[at]);
        await servers.until(now, [at % 2]);

        const isHit = trouble?.at === at;
        const by =
          isHit && trouble.is === TROUBLES[0]
            ? [at % 2, 1 - (at % 2)]
            : [at % 2];

        if (byLastVersion?.at.includes(at)) {
          await servers.takenByLastVersion(changes[at], byLastVersion.counts);
        } else {
          await servers.take(changes[at], by);
        }

        if (isHit) {
          servers.meet(trouble.is, changes[at + 1] ?? null);

          if (trouble.is === 'the next change comes as it is counted') {
            at += 1;
          }
        }

        await servers.until(now, by);
      }

      await servers.until(now + 24 * 60 * MINUTE, [0]);

      const { told, reported, dueAt } = servers.arrivals;

      observe(
        'heard',
        told
          .map(({ event, at }) =>
            heard(
              at,
              event.person.value,
              event.itemId,
              event.askedAt.getTime(),
            ),
          )
          .sort(),
      );
      observe('whole', told.every(isWhole));
      observe('left', [...reported, ...(dueAt === null ? [] : ['a count'])]);
    },
  ),
  check: (_history, observations, expected: readonly string[]): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'heard',
      'who hears of what, and when',
      seen(observations, 'heard'),
      expected,
    ) ??
    differs(
      'whole',
      'each arrival says what the inbox said',
      seen(observations, 'whole'),
      true,
    ) ??
    differs('left', 'nothing left to count', seen(observations, 'left'), []) ??
    pass,
  calibrations: [
    {
      name: 'an item is told twice',
      law: 'who hears of what, and when',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ changes }) => changes.join() === 'an old task is handed to ada',
        ),
      },
      corrupt: saying('heard', [
        heard(START + MINUTE, 'ada', 'old task', START - 120 * MINUTE),
        heard(START + MINUTE, 'ada', 'old task', START - 120 * MINUTE),
      ]),
    },
    {
      name: 'a count is left when nothing is to come',
      law: 'nothing left to count',
      history: { enumerated: 0 },
      corrupt: saying('left', ['a count']),
    },
  ],
});
