import type { LookupAddress } from 'node:dns';

import {
  type FreshLookup,
  HostResolution,
  type LookupOptions,
  STUCK_AFTER_MS,
  SYSTEM_WITHIN_MS,
  type SystemLookup,
} from '@platform/outbound/host-resolution';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const GITHUB: LookupAddress[] = [{ address: '140.82.121.6', family: 4 }];

const failure = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`getaddrinfo ${code} api.github.com`), { code });

type Answer = { error: NodeJS.ErrnoException } | { found: LookupAddress[] };

// A system resolver that answers each lookup as told, or never when told nothing.
const systemAnswering = (answer: () => Answer | null): SystemLookup =>
  vi.fn<SystemLookup>((_hostname, _options, done) => {
    const given = answer();

    if (given === null) {
      return;
    }

    setTimeout(() => {
      if ('error' in given) {
        done(given.error, []);
      } else {
        done(null, given.found);
      }
    }, 10);
  });

const looked = (
  resolution: HostResolution,
  options: LookupOptions = { all: true },
): Promise<{ error: Error | null; address: unknown; family?: number }> =>
  new Promise((resolve) => {
    resolution.lookup('api.github.com', options, (error, address, family) =>
      resolve({ error, address, family }),
    );
  });

const resolving = async (
  resolution: HostResolution,
): Promise<{ error: Error | null; address: unknown }> => {
  const answer = looked(resolution);
  await vi.advanceTimersByTimeAsync(SYSTEM_WITHIN_MS + 10);
  return answer;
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

  describe('stuck', () => {
    // The incident: getaddrinfo failed with EAI_AGAIN for every call, while a fresh process resolved the name (R11-P1-94).
    const wedged = (fresh: FreshLookup = async () => GITHUB) => {
      let answer: Answer = { error: failure('EAI_AGAIN') };
      const resolution = new HostResolution(
        systemAnswering(() => answer),
        fresh,
        () => now,
      );

      return {
        resolution,
        heals: () => {
          answer = { found: GITHUB };
        },
      };
    };

    const minutes = async (
      resolution: HostResolution,
      count: number,
    ): Promise<void> => {
      for (let minute = 0; minute < count; minute++) {
        await resolving(resolution);
        now += 60_000;
      }
      await resolving(resolution);
    };

    it('is not stuck while the system resolver answers', () => {
      const resolution = new HostResolution(
        systemAnswering(() => ({ found: GITHUB })),
        vi.fn<FreshLookup>(),
        () => now,
      );

      expect(resolution.stuck()).toBe(false);
    });

    it('is stuck once the system resolver has failed for the sustained while a fresh resolver answers', async () => {
      const { resolution } = wedged();

      await minutes(resolution, STUCK_AFTER_MS / 60_000);

      expect(resolution.stuck()).toBe(true);
    });

    it('is not stuck after a short failure', async () => {
      const { resolution } = wedged();

      await minutes(resolution, STUCK_AFTER_MS / 60_000 - 1);

      expect(resolution.stuck()).toBe(false);
    });

    it('is not stuck when a fresh resolver fails too, as when the name servers are down', async () => {
      const { resolution } = wedged(async () => {
        throw failure('ETIMEOUT');
      });

      await minutes(resolution, STUCK_AFTER_MS / 60_000 + 1);

      expect(resolution.stuck()).toBe(false);
    });

    it('is no longer stuck once the system resolver answers again', async () => {
      const { resolution, heals } = wedged();
      await minutes(resolution, STUCK_AFTER_MS / 60_000);

      heals();
      await resolving(resolution);

      expect(resolution.stuck()).toBe(false);
    });

    it('is no longer stuck when no lookup has failed lately', async () => {
      const { resolution } = wedged();
      await minutes(resolution, STUCK_AFTER_MS / 60_000);

      now += 10 * 60_000;

      expect(resolution.stuck()).toBe(false);
    });
  });
});
