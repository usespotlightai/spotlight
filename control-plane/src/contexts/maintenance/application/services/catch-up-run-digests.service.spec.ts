import { CatchUpRunDigests } from '@maintenance/application/services/catch-up-run-digests.service';
import type {
  DigestedPage,
  DigestRuns,
} from '@maintenance/application/services/digest-runs.service';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const STARTED = new Date('2026-12-01T09:00:00.000Z');

interface Asked {
  readonly after: string | null;
  readonly limit: number;
  readonly until?: Date;
}

const caughtUp = (pages: readonly DigestedPage[], failing = false) => {
  const asked: Asked[] = [];
  const logged: unknown[] = [];
  let now = STARTED;
  let failed = false;
  const digesting = partial<DigestRuns>({
    page: async (input) => {
      if (failing && !failed) {
        failed = true;
        throw new Error('the database is down');
      }

      asked.push(input);
      if (asked.length > pages.length) {
        throw new Error('no page asked for');
      }

      return pages[asked.length - 1];
    },
  });

  return {
    asked,
    logged,
    later: () => {
      now = new Date(now.getTime() + 60_000);
    },
    job: new CatchUpRunDigests(
      digesting,
      { now: () => now, sleep: async () => {} },
      partial<LoggerPort>({
        info: (fields: unknown) => {
          logged.push(fields);
        },
      }),
    ),
  };
};

const page = (
  next: string | null,
  digested = 0,
  { unreadable = 0, undigestible = 0 } = {},
): DigestedPage => ({
  read: 100,
  digested,
  unreadable,
  undigestible,
  next,
});

describe('catching up the run digests after a start', () => {
  it('digests the attempts recorded before the start, a page a turn, then stops for good', async () => {
    const { asked, logged, later, job } = caughtUp([
      page('100', 40),
      page('200', 2),
      page(null, 0),
    ]);

    await job.processDue();
    later();
    await job.processDue();
    later();
    await job.processDue();
    await job.processDue();

    expect(asked).toEqual([
      { after: null, limit: 100, until: STARTED },
      { after: '100', limit: 100, until: STARTED },
      { after: '200', limit: 100, until: STARTED },
    ]);
    expect(logged).toEqual([{ digested: 42, unreadable: 0, undigestible: 0 }]);
  });

  it('counts the attempts it could not read or digest apart from the digested ones', async () => {
    const { logged, job } = caughtUp([
      page('100', 40, { unreadable: 7 }),
      page(null, 3, { unreadable: 1, undigestible: 2 }),
    ]);

    await job.processDue();
    await job.processDue();

    expect(logged).toEqual([{ digested: 43, unreadable: 8, undigestible: 2 }]);
  });

  it('logs nothing when every attempt already had a current digest', async () => {
    const { asked, logged, job } = caughtUp([page(null, 0)]);

    await job.processDue();
    await job.processDue();

    expect(asked).toHaveLength(1);
    expect(logged).toEqual([]);
  });

  it('reads the same page again on the next turn when a page fails, still up to the start', async () => {
    const { asked, later, job } = caughtUp([page(null, 3)], true);

    later();
    await expect(job.processDue()).rejects.toThrow('the database is down');
    later();
    await job.processDue();

    expect(asked).toEqual([{ after: null, limit: 100, until: STARTED }]);
  });
});
