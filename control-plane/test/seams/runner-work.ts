// What the oracles of work that one runner takes at a time share: who holds it, for whom it is reserved, and when it may be
// taken or be given up on. Times are in seconds.
//
//   claimed at 0, 599 seconds later  // → still held
//   claimed at 0, 600 seconds later  // → free again
const MINUTE = 60;

const LEASE = 10 * MINUTE;
const LONGEST_LEASE = 65 * MINUTE;
const RESERVED_FOR = 5 * MINUTE;
const LONGEST_WAIT = 60 * MINUTE;
const MOST_ATTEMPTS = 3;
const MOST_PROVISIONS = 5;

const RUNNERS = ['a', 'b'] as const;

export type Runner = (typeof RUNNERS)[number];

export interface Work {
  readonly since: number;
  readonly held: {
    readonly by: Runner;
    readonly from: number;
    readonly until: number;
  } | null;
  readonly attempts: number;
  readonly reserved: { readonly by: Runner; readonly until: number } | null;
  readonly provisions: number;
  readonly provisionFrom: number;
}

export const newWork = (since: number): Work => ({
  since,
  held: null,
  attempts: 0,
  reserved: null,
  provisions: 0,
  provisionFrom: 0,
});

export const holderAt = ({ held }: Work, now: number): Runner | null =>
  held && now < held.until && now < held.from + LONGEST_LEASE ? held.by : null;

export const usedUp = (work: Work): boolean => work.attempts >= MOST_ATTEMPTS;

export const waitedOutAt = (work: Work, now: number): boolean =>
  holderAt(work, now) === null && now > work.since + LONGEST_WAIT;

// Whether that runner may take it, or any runner that it isn't reserved for.
export const freeAt = (work: Work, now: number, by: Runner | null): boolean =>
  holderAt(work, now) === null &&
  !waitedOutAt(work, now) &&
  !usedUp(work) &&
  (work.reserved === null ||
    now >= work.reserved.until ||
    work.reserved.by === by);

export const reservableAt = (work: Work, now: number): boolean =>
  freeAt(work, now, null) &&
  work.reserved === null &&
  now >= work.provisionFrom;

export const takenBy = (work: Work, by: Runner, now: number): Work => ({
  ...work,
  held: { by, from: now, until: now + LEASE },
  attempts: work.attempts + 1,
  reserved: null,
});

export const reservedFor = (work: Work, by: Runner, now: number): Work => ({
  ...work,
  reserved: { by, until: now + RESERVED_FOR },
});

export const renewedAt = (work: Work, now: number): Work => ({
  ...work,
  held: work.held && { ...work.held, until: now + LEASE },
});

export const letGo = (work: Work): Work => ({
  ...work,
  held: null,
  reserved: null,
});

// Null when no more runners are asked for: each failure waits twice as long as the one before, from 5 seconds.
export const provisionFailedAt = (work: Work, now: number): Work | null => {
  const provisions = work.provisions + 1;

  return provisions === MOST_PROVISIONS
    ? null
    : {
        ...work,
        reserved: null,
        provisions,
        provisionFrom: now + 5 * 2 ** (provisions - 1),
      };
};

export const WAITS = {
  '5 seconds': 5,
  '4 minutes 55': 5 * MINUTE - 5,
  '5 minutes': 5 * MINUTE,
  'an hour': 60 * MINUTE,
} as const;

export type Wait = keyof typeof WAITS;

export const isWait = (step: string): step is Wait => step in WAITS;

type Before = Wait | 'a claims' | 'a renews' | 'reserved for a' | 'no runner a';

const LAPSED = ['a claims', '5 minutes', '5 minutes'] as const;

// What happened before the steps of a history: the states that take many steps to reach.
export const STARTS = {
  waiting: [],
  claimed: ['a claims'],
  reserved: ['reserved for a'],
  'reserved for more than an hour': ['reserved for a', 'an hour', '5 seconds'],
  'on its last attempt': [...LAPSED, ...LAPSED, 'a claims'],
  'held for an hour': [
    'a claims',
    ...Array.from(
      { length: 12 },
      () => ['5 minutes', 'a renews'] as const,
    ).flat(),
  ],
  'waiting for its fifth runner': Array.from(
    { length: 4 },
    () => ['reserved for a', 'no runner a', '5 minutes'] as const,
  ).flat(),
} as const satisfies Record<string, readonly Before[]>;

export type Start = keyof typeof STARTS;
