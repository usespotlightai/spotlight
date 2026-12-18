import { type LookupAddress, lookup, promises as dns } from 'node:dns';

import { firstOf } from '@shared-kernel/domain/item-at';

export type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

export interface LookupOptions {
  readonly all?: boolean;
  readonly family?: number | 'IPv4' | 'IPv6';
  readonly hints?: number;
}

export type Lookup = (
  hostname: string,
  options: LookupOptions,
  done: LookupCallback,
) => void;

/** Every address a name has: the system resolver's way, `dns.lookup`, which runs getaddrinfo on libuv's threadpool. */
export type SystemLookup = (
  hostname: string,
  options: LookupOptions & { readonly all: true },
  done: (error: NodeJS.ErrnoException | null, found: LookupAddress[]) => void,
) => void;

/** Every address a name has, asked of the name servers by a resolver made for the one question. */
export type FreshLookup = (
  hostname: string,
  family: 4 | 6 | null,
) => Promise<LookupAddress[]>;

// The system resolver answers in milliseconds; past this, a fresh resolver is asked beside it.
export const SYSTEM_WITHIN_MS = 2_000;

// The system resolver that answered nothing for this long while a fresh resolver answered is stuck: only a new process clears it (R11-P1-94).
export const STUCK_AFTER_MS = 3 * 60_000;

// A stuck resolver is one still failing: its last failure is this recent.
const STILL_FAILING_MS = 2 * 60_000;

const FRESH_TIMEOUT_MS = 2_000;
const FRESH_TRIES = 2;

// getaddrinfo's answer when no name server answered in time: in the incident, every lookup gave it after musl's 5 s timeout.
const PASSING = new Set(['EAI_AGAIN']);

const familyOf = (family: LookupOptions['family']): 4 | 6 | null =>
  family === 4 || family === 'IPv4'
    ? 4
    : family === 6 || family === 'IPv6'
      ? 6
      : null;

const askedFresh: FreshLookup = async (hostname, family) => {
  const resolver = new dns.Resolver({
    timeout: FRESH_TIMEOUT_MS,
    tries: FRESH_TRIES,
  });

  try {
    const [v4, v6] = await Promise.allSettled([
      family === 6 ? Promise.resolve([]) : resolver.resolve4(hostname),
      family === 4 ? Promise.resolve([]) : resolver.resolve6(hostname),
    ]);
    const found = [
      ...(v4.status === 'fulfilled' ? v4.value : []).map((address) => ({
        address,
        family: 4,
      })),
      ...(v6.status === 'fulfilled' ? v6.value : []).map((address) => ({
        address,
        family: 6,
      })),
    ];

    const failed = [v4, v6].find((each) => each.status === 'rejected');

    if (found.length === 0) {
      throw failed?.reason ?? new Error(`${hostname} resolves to nothing`);
    }

    return found;
  } finally {
    resolver.cancel();
  }
};

const answered = (
  options: LookupOptions,
  error: NodeJS.ErrnoException | null,
  found: LookupAddress[],
  done: LookupCallback,
): void => {
  if (error) {
    done(error, options.all ? [] : '');
    return;
  }

  const first = firstOf(found);

  if (options.all) {
    done(null, found);
  } else if (first !== undefined) {
    done(null, first.address, first.family);
  } else {
    done(
      Object.assign(new Error('The name resolves to nothing'), {
        code: 'ENOTFOUND',
      }),
      '',
    );
  }
};

const systemLookup: SystemLookup = (hostname, options, done) =>
  lookup(hostname, options, done);

/**
 * Resolves the names outbound calls connect to. It asks the system resolver first, and a fresh resolver when the system's
 * fails for a reason that passes or is slow, so a system resolver that is stuck or starved does not stop the calls.
 * A fresh resolver runs on the event loop, apart from getaddrinfo and libuv's threadpool.
 */
export class HostResolution {
  #failingSince: number | null = null;
  #lastFailure: number | null = null;
  #freshAnsweredAt: number | null = null;

  constructor(
    private readonly system: SystemLookup = systemLookup,
    private readonly fresh: FreshLookup = askedFresh,
    private readonly now: () => number = Date.now,
  ) {}

  readonly lookup: Lookup = (hostname, options, done) => {
    let settled = false;
    let slow: NodeJS.Timeout | undefined;
    let freshAsked: Promise<LookupAddress[] | null> | null = null;
    const answer = (
      error: NodeJS.ErrnoException | null,
      found: LookupAddress[],
    ): void => {
      clearTimeout(slow);
      if (!settled) {
        settled = true;
        answered(options, error, found, done);
      }
    };
    const askFresh = (): Promise<LookupAddress[] | null> => {
      freshAsked ??= this.fresh(hostname, familyOf(options.family)).then(
        (found) => {
          this.#freshAnsweredAt = this.now();
          answer(null, found);
          return found;
        },
        () => null,
      );
      return freshAsked;
    };

    slow = setTimeout(() => {
      this.failed();
      void askFresh();
    }, SYSTEM_WITHIN_MS);
    slow.unref();

    this.system(hostname, { ...options, all: true }, (error, found) => {
      if (!error) {
        this.#failingSince = null;
        answer(null, found);
        return;
      }

      if (!PASSING.has(error.code ?? '')) {
        answer(error, []);
        return;
      }

      this.failed();
      void askFresh().then((fresh) => {
        if (fresh === null) {
          answer(error, []);
        }
      });
    });
  };

  /** True once the system resolver has failed for a sustained while, and still fails, while a fresh resolver answers. */
  stuck(): boolean {
    const now = this.now();
    const since = this.#failingSince;

    return (
      since !== null &&
      now - since >= STUCK_AFTER_MS &&
      this.#lastFailure !== null &&
      now - this.#lastFailure <= STILL_FAILING_MS &&
      this.#freshAnsweredAt !== null &&
      this.#freshAnsweredAt >= since
    );
  }

  private failed(): void {
    const at = this.now();
    this.#failingSince ??= at;
    this.#lastFailure = at;
  }
}
