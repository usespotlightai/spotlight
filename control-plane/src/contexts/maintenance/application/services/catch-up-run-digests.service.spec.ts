import { DigestingStoppedError } from '@maintenance/application/errors/digesting-stopped.error';
import { CatchUpRunDigests } from '@maintenance/application/services/catch-up-run-digests.service';
import type {
  DigestedPage,
  DigestRuns,
} from '@maintenance/application/services/digest-runs.service';
import type { RunAttempt } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const STARTED = new Date('2026-12-01T09:00:00.000Z');

interface Asked {
  readonly after: string | null;
  readonly limit: number;
  readonly until?: Date;
  readonly except?: readonly RunAttempt[];
}

const caughtUp = (
  pages: readonly DigestedPage[],
  failing = false,
  again: () => Promise<boolean> = async () => true,
  stopping: readonly RunAttempt[] = [],
) => {
  const tried: string[] = [];
  const warned: unknown[] = [];
  const asked: Asked[] = [];
  const logged: unknown[] = [];
  let now = STARTED;
  let failed = false;
  const digesting = partial<DigestRuns>({
    triedAgain: async ({ runId }) => {
      tried.push(runId.value);
      return again();
    },
    page: async (input) => {
      if (failing && !failed) {
        failed = true;
        throw new Error('the database is down');
      }

      const stops = stopping.find((each) => !input.except?.includes(each));

      if (stops) {
        throw new DigestingStoppedError(stops, new Error('out of memory'));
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
    tried,
    warned,
    later: (minutes = 1) => {
      now = new Date(now.getTime() + minutes * 60_000);
    },
    job: new CatchUpRunDigests(
      digesting,
      { now: () => now, sleep: async () => {} },
      partial<LoggerPort>({
        info: (fields: unknown) => {
          logged.push(fields);
        },
        warn: (fields: unknown) => {
          warned.push(fields);
        },
      }),
    ),
  };
};

const page = (
  next: string | null,
  digested = 0,
  {
    unreadable = 0,
    undigestible = 0,
    failed = [],
  }: {
    readonly unreadable?: number;
    readonly undigestible?: number;
    readonly failed?: readonly RunAttempt[];
  } = {},
): DigestedPage => ({
  read: 100,
  digested,
  unreadable,
  undigestible,
  failed,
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
      { after: null, limit: 100, until: STARTED, except: [] },
      { after: '100', limit: 100, until: STARTED, except: [] },
      { after: '200', limit: 100, until: STARTED, except: [] },
    ]);
    expect(logged).toEqual([
      { digested: 42, unreadable: 0, undigestible: 0, failed: 0 },
    ]);
  });

  it('counts the attempts it could not read or digest apart from the digested ones', async () => {
    const { logged, job } = caughtUp([
      page('100', 40, { unreadable: 7 }),
      page(null, 3, { unreadable: 1, undigestible: 2 }),
    ]);

    await job.processDue();
    await job.processDue();

    expect(logged).toEqual([
      { digested: 43, unreadable: 8, undigestible: 2, failed: 0 },
    ]);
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

    expect(asked).toEqual([
      { after: null, limit: 100, until: STARTED, except: [] },
    ]);
  });

  const refused = { runId: RunId.of('run_1'), attempt: 1 };

  it('goes on past an attempt that failed, and tries it again later until it is kept', async () => {
    let kept = false;
    const { asked, logged, tried, later, job } = caughtUp(
      [page('100', 99, { failed: [refused] }), page(null, 5)],
      false,
      async () => kept,
    );

    await job.processDue();
    await job.processDue();
    expect(asked.map((each) => each.after)).toEqual([null, '100']);
    expect(logged).toMatchObject([{ digested: 104, failed: 1 }]);
    expect(tried).toEqual([]);

    later();
    await job.processDue();
    await job.processDue();
    expect(tried).toEqual(['run_1']);

    kept = true;
    later(10);
    await job.processDue();
    later(600);
    await job.processDue();
    expect(tried).toEqual(['run_1', 'run_1']);
  });

  it('stops trying an attempt after 3 more failures', async () => {
    const { tried, warned, later, job } = caughtUp(
      [page(null, 0, { failed: [refused] })],
      false,
      async () => false,
    );

    for (let hour = 0; hour < 8; hour += 1) {
      await job.processDue();
      later(60);
    }

    expect(tried).toHaveLength(3);
    expect(warned).toEqual([{ runId: 'run_1', attempt: 1, failures: 4 }]);
  });

  it('does not count a try while the database is down', async () => {
    let tries = 0;
    const { tried, later, job } = caughtUp(
      [page(null, 0, { failed: [refused] })],
      false,
      async () => {
        tries += 1;
        if (tries <= 5) throw new Error('the database is down');
        return true;
      },
    );

    await job.processDue();
    later();
    for (let turn = 0; turn < 5; turn += 1) {
      await expect(job.processDue()).rejects.toThrow('the database is down');
      later();
    }
    await job.processDue();
    await job.processDue();
    expect(tried).toHaveLength(6);
  });

  it('passes over an attempt that stops the page 5 times in a row, and tries it again later', async () => {
    const { asked, logged, tried, later, job } = caughtUp(
      [page(null, 3)],
      false,
      async () => true,
      [refused],
    );

    for (let turn = 0; turn < 5; turn += 1) {
      await expect(job.processDue()).rejects.toThrow('An outage stopped');
    }
    await job.processDue();

    expect(asked).toMatchObject([{ after: null, except: [refused] }]);
    expect(logged).toMatchObject([{ digested: 3, failed: 1 }]);
    expect(tried).toEqual([]);

    later();
    await job.processDue();
    expect(tried).toEqual(['run_1']);
  });

  it('tries the next one first after an outage at an attempt tried again', async () => {
    const other = { runId: RunId.of('run_2'), attempt: 1 };
    const { tried, later, job } = caughtUp(
      [page(null, 0, { failed: [refused, other] })],
      false,
      async () => {
        if (tried.join() === 'run_1') throw new Error('out of memory');
        return true;
      },
    );

    await job.processDue();
    later();
    await expect(job.processDue()).rejects.toThrow('out of memory');
    await job.processDue();

    expect(tried).toEqual(['run_1', 'run_2']);
  });
});
