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

// The host every deployment reaches, checked to tell a stuck system resolver from a name no one can resolve (R11-P1-94).
export const CHECKED_HOST = 'api.github.com';

// At most one check of the checked host this often, however often the health probe asks.
export const CHECK_EVERY_MS = 30_000;

// musl gives up after 5 s; a check's system lookup that takes longer than this counts as failing.
export const CHECK_WITHIN_MS = 10_000;

// Checks that found the system resolver failing while a fresh one answered, for this long in a row, mean it is stuck: only a new process clears it.
export const STUCK_AFTER_MS = 3 * 60_000;

// Checks further apart than this are not in a row.
const CHECKS_APART_MS = 2 * 60_000;

const FRESH_TIMEOUT_MS = 2_000;
const FRESH_TRIES = 2;

// getaddrinfo's answer when no name server answered in time: in the incident, every lookup gave it after musl's 5 s timeout.
const PASSING = new Set(['EAI_AGAIN']);

type SystemCheck = 'answered' | 'failing' | 'refused';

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

const errnoOf = (error: unknown): NodeJS.ErrnoException =>
  error instanceof Error ? error : new Error(String(error));

const systemLookup: SystemLookup = (hostname, options, done) =>
  lookup(hostname, options, done);

/**
 * Resolves the names outbound calls connect to. It asks the system resolver first, and a fresh resolver when the system's
 * fails for a reason that passes or is slow, so a system resolver that is stuck or starved does not stop the calls.
 * A fresh resolver runs on the event loop, apart from getaddrinfo and libuv's threadpool.
 *
 * Whether the system resolver is stuck rests only on its own checks of one fixed host, never on the names outbound calls
 * ask for, so a tenant's host that fails to resolve cannot make the process report itself unhealthy.
 */
export class HostResolution {
  // The first of the checks in a row that found the system resolver failing while a fresh one answered, and the last.
  #failingSince: number | null = null;
  #failingAt: number | null = null;
  #checkedAt: number | null = null;
  #checking = false;

  constructor(
    private readonly system: SystemLookup = systemLookup,
    private readonly fresh: FreshLookup = askedFresh,
    private readonly now: () => number = Date.now,
    private readonly checkedHost: string = CHECKED_HOST,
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
    // A throw on the way to an answer goes to the caller; one from the caller's own callback has nowhere to go.
    const failed = (error: unknown): void => {
      try {
        answer(errnoOf(error), []);
      } catch {
        // The caller's callback threw on the error it was given.
      }
    };
    const askFresh = (): Promise<LookupAddress[] | null> =>
      (freshAsked ??= this.fresh(hostname, familyOf(options.family)).then(
        (found) => found,
        () => null,
      ));
    const freshOr = (otherwise: () => void): void => {
      askFresh()
        .then((found) => {
          if (found === null) {
            otherwise();
          } else {
            answer(null, found);
          }
        })
        .catch(failed);
    };
    const askSystem = (): void => {
      slow = setTimeout(() => freshOr(() => undefined), SYSTEM_WITHIN_MS);
      slow.unref();

      this.system(hostname, { ...options, all: true }, (error, found) => {
        if (!error) {
          this.#systemAnswered();
          answer(null, found);
          return;
        }

        if (!PASSING.has(error.code ?? '')) {
          answer(error, []);
          return;
        }

        freshOr(() => answer(error, []));
      });
    };

    // While the system resolver is known stuck, a new connection does not wait on it and hold a threadpool thread.
    if (this.#stuckSince(this.now()) === null) {
      askSystem();
    } else {
      freshOr(askSystem);
    }
  };

  /**
   * When the system resolver became stuck, or null: its checks of the fixed host have found it failing, while a fresh
   * resolver answered, for a sustained while in a row. Answers at once from the last checks, and starts a new check when
   * the last is old enough.
   */
  stuckSince(): Date | null {
    const now = this.now();

    if (
      !this.#checking &&
      (this.#checkedAt === null || now - this.#checkedAt >= CHECK_EVERY_MS)
    ) {
      void this.check();
    }

    const since = this.#stuckSince(now);

    return since === null ? null : new Date(since);
  }

  /** Asks the system resolver for the fixed host and, when it fails, a fresh resolver too, and keeps what they show. */
  async check(): Promise<void> {
    const at = this.now();
    this.#checking = true;
    this.#checkedAt = at;

    try {
      const system = await this.#systemCheck();
      const fresh =
        system === 'failing' &&
        (await this.fresh(this.checkedHost, null).then(
          () => true,
          () => false,
        ));

      if (!fresh) {
        // The system resolver answered, or no name server did: a real outage, not a stuck process.
        this.#failingSince = null;
        this.#failingAt = null;
        return;
      }

      const inARow =
        this.#failingAt !== null && at - this.#failingAt <= CHECKS_APART_MS;
      this.#failingSince = inARow ? (this.#failingSince ?? at) : at;
      this.#failingAt = at;
    } finally {
      this.#checking = false;
    }
  }

  #stuckSince(now: number): number | null {
    const since = this.#failingSince;
    const at = this.#failingAt;

    return since !== null &&
      at !== null &&
      at - since >= STUCK_AFTER_MS &&
      now - at <= CHECKS_APART_MS
      ? since
      : null;
  }

  #systemAnswered(): void {
    this.#failingSince = null;
    this.#failingAt = null;
  }

  #systemCheck(): Promise<SystemCheck> {
    return new Promise((resolve) => {
      const late = setTimeout(() => resolve('failing'), CHECK_WITHIN_MS);
      late.unref();
      const checked = (outcome: SystemCheck): void => {
        clearTimeout(late);
        resolve(outcome);
      };

      try {
        this.system(this.checkedHost, { all: true }, (error) => {
          if (!error) {
            checked('answered');
          } else {
            checked(PASSING.has(error.code ?? '') ? 'failing' : 'refused');
          }
        });
      } catch {
        checked('refused');
      }
    });
  }
}
