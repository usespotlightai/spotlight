import type { LookupAddress } from 'node:dns';

import {
  CHECK_EVERY_MS,
  CHECK_WITHIN_MS,
  CHECKED_HOST,
  type FreshLookup,
  HostResolution,
  type LookupOptions,
  STUCK_AFTER_MS,
  SYSTEM_WITHIN_MS,
  type SystemLookup,
} from '@platform/outbound/host-resolution';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const GITHUB: LookupAddress[] = [{ address: '140.82.121.6', family: 4 }];
const TENANT = 'hooks.tenant.example';

const failure = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`getaddrinfo ${code} api.github.com`), { code });

type Answer = { error: NodeJS.ErrnoException } | { found: LookupAddress[] };

// A system resolver that answers each lookup as told, after the delay, or never when told nothing.
const systemAnswering = (
  answer: (hostname: string) => Answer | null,
  after = 10,
): SystemLookup =>
  vi.fn<SystemLookup>((hostname, _options, done) => {
    const given = answer(hostname);

    if (given === null) {
      return;
    }

    setTimeout(() => {
      if ('error' in given) {
        done(given.error, []);
      } else {
        done(null, given.found);
      }
    }, after);
  });

// A fresh resolver that answers after the delay.
const freshAnswering =
  (answer: () => LookupAddress[] | Error, after: number): FreshLookup =>
  () =>
    new Promise((resolve, reject) => {
      setTimeout(() => {
        const given = answer();
        if (given instanceof Error) {
          reject(given);
        } else {
          resolve(given);
        }
      }, after);
    });

const looked = (
  resolution: HostResolution,
  options: LookupOptions = { all: true },
  hostname = 'api.github.com',
): Promise<{ error: Error | null; address: unknown; family?: number }> =>
  new Promise((resolve) => {
    resolution.lookup(hostname, options, (error, address, family) =>
      resolve({ error, address, family }),
    );
  });

const resolving = async (
  resolution: HostResolution,
  hostname = 'api.github.com',
): Promise<{ error: Error | null; address: unknown }> => {
  const answer = looked(resolution, { all: true }, hostname);
  await vi.advanceTimersByTimeAsync(SYSTEM_WITHIN_MS + 10);
  return answer;
};

// Every callback a lookup gives, after the given time.
const callbacks = async (
  resolution: HostResolution,
  ms: number,
): Promise<unknown[][]> => {
  const given: unknown[][] = [];
  resolution.lookup('api.github.com', { all: true }, (...args) => {
    given.push(args);
  });
  await vi.advanceTimersByTimeAsync(ms);
  return given;
};

let now: number;

beforeEach(() => {
  vi.useFakeTimers();
  now = Date.parse('2026-12-17T18:56:20Z');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('HostResolution', () => {
  it('answers with what the system resolver found, and asks no fresh resolver', async () => {
    const fresh = vi.fn<FreshLookup>();
    const resolution = new HostResolution(
      systemAnswering(() => ({ found: GITHUB })),
      fresh,
      () => now,
    );

    expect(await resolving(resolution)).toEqual({
      error: null,
      address: GITHUB,
      family: undefined,
    });
    expect(fresh).not.toHaveBeenCalled();
  });

  it('gives one address when the caller asks for one', async () => {
    const resolution = new HostResolution(
      systemAnswering(() => ({ found: GITHUB })),
      vi.fn<FreshLookup>(),
      () => now,
    );

    const answer = looked(resolution, {});
    await vi.advanceTimersByTimeAsync(20);

    expect(await answer).toEqual({
      error: null,
      address: '140.82.121.6',
      family: 4,
    });
  });

  it('asks a fresh resolver when the system resolver gives EAI_AGAIN, and answers with what it found', async () => {
    const fresh = vi.fn<FreshLookup>(async () => GITHUB);
    const resolution = new HostResolution(
      systemAnswering(() => ({ error: failure('EAI_AGAIN') })),
      fresh,
      () => now,
    );

    expect(await resolving(resolution)).toMatchObject({
      error: null,
      address: GITHUB,
    });
    expect(fresh).toHaveBeenCalledWith('api.github.com', null);
  });

  it('asks a fresh resolver when the system resolver does not answer in time, as when its threadpool is starved', async () => {
    const resolution = new HostResolution(
      systemAnswering(() => null),
      async () => GITHUB,
      () => now,
    );

    expect(await resolving(resolution)).toMatchObject({
      error: null,
      address: GITHUB,
    });
  });

  it('gives the system resolver’s error when the fresh resolver finds nothing either', async () => {
    const resolution = new HostResolution(
      systemAnswering(() => ({ error: failure('EAI_AGAIN') })),
      async () => {
        throw failure('ETIMEOUT');
      },
      () => now,
    );

    const { error } = await resolving(resolution);

    expect(error).toMatchObject({ code: 'EAI_AGAIN' });
  });

  it('gives a name that does not exist as it is, and asks no fresh resolver', async () => {
    const fresh = vi.fn<FreshLookup>();
    const resolution = new HostResolution(
      systemAnswering(() => ({ error: failure('ENOTFOUND') })),
      fresh,
      () => now,
    );

    const { error } = await resolving(resolution);

    expect(error).toMatchObject({ code: 'ENOTFOUND' });
    expect(fresh).not.toHaveBeenCalled();
  });

  it('asks a fresh resolver for only the family the caller wants', async () => {
    const fresh = vi.fn<FreshLookup>(async () => GITHUB);
    const resolution = new HostResolution(
      systemAnswering(() => ({ error: failure('EAI_AGAIN') })),
      fresh,
      () => now,
    );

    const answer = looked(resolution, { all: true, family: 4 });
    await vi.advanceTimersByTimeAsync(20);
    await answer;

    expect(fresh).toHaveBeenCalledWith('api.github.com', 4);
  });

  it('asks a fresh resolver for IPv6 alone, by number or by name', async () => {
    const fresh = vi.fn<FreshLookup>(async () => GITHUB);
    const resolution = new HostResolution(
      systemAnswering(() => ({ error: failure('EAI_AGAIN') })),
      fresh,
      () => now,
    );

    for (const family of [6, 'IPv6', 'IPv4'] as const) {
      const answer = looked(resolution, { all: true, family });
      await vi.advanceTimersByTimeAsync(20);
      await answer;
    }

    expect(fresh.mock.calls.map(([, family]) => family)).toEqual([6, 6, 4]);
  });

  it('calls back once when the system resolver gives EAI_AGAIN after a fresh resolver was asked for being slow', async () => {
    const resolution = new HostResolution(
      systemAnswering(
        () => ({ error: failure('EAI_AGAIN') }),
        SYSTEM_WITHIN_MS + 1_000,
      ),
      freshAnswering(() => GITHUB, 1_500),
      () => now,
    );

    const given = await callbacks(resolution, SYSTEM_WITHIN_MS + 5_000);

    expect(given).toEqual([[null, GITHUB]]);
  });

  it('calls back once with the system resolver’s error when it gives EAI_AGAIN after the slow fresh resolver failed', async () => {
    const fresh = vi.fn(freshAnswering(() => failure('ETIMEOUT'), 100));
    const resolution = new HostResolution(
      systemAnswering(
        () => ({ error: failure('EAI_AGAIN') }),
        SYSTEM_WITHIN_MS + 1_000,
      ),
      fresh,
      () => now,
    );

    const given = await callbacks(resolution, SYSTEM_WITHIN_MS + 5_000);

    expect(given).toHaveLength(1);
    expect(given[0]?.[0]).toMatchObject({ code: 'EAI_AGAIN' });
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('answers with a slow system lookup that then succeeds, while the fresh resolver has not answered', async () => {
    const resolution = new HostResolution(
      systemAnswering(() => ({ found: GITHUB }), SYSTEM_WITHIN_MS + 1_000),
      () => new Promise(() => undefined),
      () => now,
    );

    const given = await callbacks(resolution, SYSTEM_WITHIN_MS + 5_000);

    expect(given).toEqual([[null, GITHUB]]);
  });

  it('calls back once when a slow system lookup succeeds after the fresh resolver answered', async () => {
    const other: LookupAddress[] = [{ address: '140.82.121.5', family: 4 }];
    const resolution = new HostResolution(
      systemAnswering(() => ({ found: other }), SYSTEM_WITHIN_MS + 1_000),
      freshAnswering(() => GITHUB, 100),
      () => now,
    );

    const given = await callbacks(resolution, SYSTEM_WITHIN_MS + 5_000);

    expect(given).toEqual([[null, GITHUB]]);
  });

  describe('stuckSince', () => {
    type Wedge = {
      system: (hostname: string) => Answer | null;
      fresh: () => LookupAddress[] | Error;
    };

    // The incident: getaddrinfo failed with EAI_AGAIN for every call, while a fresh process resolved the name (R11-P1-94).
    const WEDGED: Wedge = {
      system: () => ({ error: failure('EAI_AGAIN') }),
      fresh: () => GITHUB,
    };

    const resolutionOf = (wedge: Wedge) => {
      const state = { ...wedge };
      const system = vi.fn<SystemLookup>(
        systemAnswering((hostname) => state.system(hostname)),
      );
      const fresh = vi.fn<FreshLookup>(freshAnswering(() => state.fresh(), 10));
      const resolution = new HostResolution(system, fresh, () => now);

      return { resolution, state, system, fresh };
    };

    // The health probe asks every 10 s, as compose's healthcheck does, for the given while.
    const probedFor = async (
      resolution: HostResolution,
      ms: number,
    ): Promise<Date | null> => {
      const end = now + ms;
      while (now < end) {
        resolution.stuckSince();
        await vi.advanceTimersByTimeAsync(CHECK_WITHIN_MS / 10);
        now += 10_000 - CHECK_WITHIN_MS / 10;
        await vi.advanceTimersByTimeAsync(10_000 - CHECK_WITHIN_MS / 10);
      }
      resolution.stuckSince();
      await vi.advanceTimersByTimeAsync(50);
      return resolution.stuckSince();
    };

    it('is stuck once the checks find the system resolver failing while a fresh resolver answers, for the sustained while', async () => {
      const { resolution } = resolutionOf(WEDGED);
      const started = now;

      const since = await probedFor(
        resolution,
        STUCK_AFTER_MS + CHECK_EVERY_MS,
      );

      expect(since).toEqual(new Date(started));
    });

    it('is not stuck after a short failure', async () => {
      const { resolution } = resolutionOf(WEDGED);

      expect(
        await probedFor(resolution, STUCK_AFTER_MS - CHECK_EVERY_MS),
      ).toBeNull();
    });

    it('counts a system lookup that never answers as failing', async () => {
      const { resolution } = resolutionOf({ ...WEDGED, system: () => null });

      expect(
        await probedFor(resolution, STUCK_AFTER_MS + 2 * CHECK_EVERY_MS),
      ).not.toBeNull();
    });

    it('checks the fixed host at most once in a while, however often it is asked', async () => {
      const { resolution, system } = resolutionOf(WEDGED);

      for (let probe = 0; probe < 10; probe++) {
        resolution.stuckSince();
        await vi.advanceTimersByTimeAsync(50);
        now += 1_000;
      }

      expect(system).toHaveBeenCalledTimes(1);
      expect(system).toHaveBeenCalledWith(
        CHECKED_HOST,
        { all: true },
        expect.any(Function),
      );
    });

    it('asks no fresh resolver while the system resolver answers its checks', async () => {
      const { resolution, fresh } = resolutionOf({
        system: () => ({ found: GITHUB }),
        fresh: () => GITHUB,
      });

      expect(await probedFor(resolution, STUCK_AFTER_MS)).toBeNull();
      expect(fresh).not.toHaveBeenCalled();
    });

    it('is never stuck from sparse failures of one host, however far apart', async () => {
      let fails = false;
      const { resolution } = resolutionOf({
        system: (hostname) =>
          hostname === CHECKED_HOST && !fails
            ? { found: GITHUB }
            : { error: failure('EAI_AGAIN') },
        fresh: () => GITHUB,
      });

      fails = true;
      await resolving(resolution);
      fails = false;
      expect(await probedFor(resolution, STUCK_AFTER_MS)).toBeNull();
      fails = true;
      await resolving(resolution);

      expect(resolution.stuckSince()).toBeNull();
    });

    it('is not stuck from two failing checks too far apart to be in a row', async () => {
      const { resolution } = resolutionOf(WEDGED);

      resolution.stuckSince();
      await vi.advanceTimersByTimeAsync(50);
      now += STUCK_AFTER_MS + 1;
      resolution.stuckSince();
      await vi.advanceTimersByTimeAsync(50);

      expect(resolution.stuckSince()).toBeNull();
    });

    it('is never stuck from a tenant’s host that the system resolver cannot resolve', async () => {
      const { resolution } = resolutionOf({
        system: (hostname) =>
          hostname === TENANT
            ? { error: failure('EAI_AGAIN') }
            : { found: GITHUB },
        fresh: () => GITHUB,
      });

      for (let minute = 0; minute < 10; minute++) {
        await resolving(resolution, TENANT);
        expect(await probedFor(resolution, 60_000)).toBeNull();
      }
    });

    it('is never stuck when a fresh resolver fails too, as when the name servers are down', async () => {
      const { resolution } = resolutionOf({
        ...WEDGED,
        fresh: () => failure('ETIMEOUT'),
      });

      expect(await probedFor(resolution, 3 * STUCK_AFTER_MS)).toBeNull();
    });

    it('is no longer stuck once the system resolver answers again', async () => {
      const { resolution, state } = resolutionOf(WEDGED);
      await probedFor(resolution, STUCK_AFTER_MS + CHECK_EVERY_MS);

      state.system = () => ({ found: GITHUB });
      now += CHECK_EVERY_MS;

      expect(await probedFor(resolution, 0)).toBeNull();
    });

    it('asks a fresh resolver first while stuck, and the system resolver when the fresh one fails', async () => {
      const { resolution, state, system, fresh } = resolutionOf(WEDGED);
      await probedFor(resolution, STUCK_AFTER_MS + CHECK_EVERY_MS);
      system.mockClear();
      fresh.mockClear();

      const answer = looked(resolution, { all: true }, TENANT);
      await vi.advanceTimersByTimeAsync(20);

      expect(await answer).toMatchObject({ error: null, address: GITHUB });
      expect(fresh).toHaveBeenCalledWith(TENANT, null);
      expect(system).not.toHaveBeenCalledWith(
        TENANT,
        expect.anything(),
        expect.anything(),
      );

      state.fresh = () => failure('ENOTFOUND');
      state.system = () => ({ found: GITHUB });
      const fallen = looked(resolution, { all: true }, TENANT);
      await vi.advanceTimersByTimeAsync(50);

      expect(await fallen).toMatchObject({ error: null, address: GITHUB });
      expect(system).toHaveBeenCalledWith(
        TENANT,
        expect.anything(),
        expect.anything(),
      );
    });
  });
});
