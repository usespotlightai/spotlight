import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import { describe, expect, it, vi } from 'vitest';

const MAX_TRIES = 3;

const STALE = new Error('Another server saved it.');

class Item implements HasPendingJob<Item> {
  constructor(
    readonly attempts: number,
    readonly state: 'pending' | 'leased' | 'done' | 'dead-lettered',
    readonly lastTry: boolean,
    readonly spent = 0,
    readonly waitingSince: Date | null = null,
  ) {}

  get hasPendingJob(): boolean {
    return this.state === 'pending' || this.state === 'leased';
  }

  get jobExhausted(): boolean {
    return this.attempts >= MAX_TRIES;
  }

  leaseJob(): Item {
    return this.with(this.attempts + 1, 'leased');
  }

  scheduleRetry(): Item {
    return this.with(this.attempts, this.lastTry ? 'dead-lettered' : 'pending');
  }

  waitJob(now: Date): Item {
    return new Item(
      this.attempts - 1,
      'pending',
      this.lastTry,
      this.spent,
      now,
    );
  }

  deadLetter(): Item {
    return this.with(this.attempts, 'dead-lettered');
  }

  spending(more: number): Item {
    return new Item(this.attempts, this.state, this.lastTry, this.spent + more);
  }

  private with(attempts: number, state: Item['state']): Item {
    return new Item(attempts, state, this.lastTry, this.spent);
  }
}

const looping = (
  start: Item,
  processed: (item: Item, save: (item: Item) => void) => Promise<Item | null>,
  leased: () => Promise<void> = async () => {},
  lastLook?: (item: Item) => Promise<Item | null>,
  saving: (item: Item) => void = () => {},
) => {
  let stored = start;
  let transacting = false;
  const save = (item: Item) => {
    stored = item;
  };
  const report = vi.fn();
  const error = vi.fn();
  const logger: LoggerPort = {
    debug: vi.fn(),
    info: vi.fn(),
    error,
    warn: vi.fn(),
  };
  const telemetry = telemetryInMemory();

  const loop = new JobLoop<Item, string>(
    {
      name: 'Judging runs',
      batchSize: 1,
      due: async () => (stored.state === 'pending' ? stored : null),
      find: async () => stored,
      save: async (item) => {
        saving(item);
        stored = item;
      },
      keyOf: () => 'item',
      ids: () => ({ workspaceId: 'workspace-1', runId: 'run-1' }),
      about: (item) => ({ attempts: item.attempts }),
      process: (item) => processed(item, save),
      stale: (thrown) => thrown === STALE,
      ...(lastLook && { lastLook }),
    },
    {
      inTransaction: async <T>(work: () => Promise<T>) => {
        transacting = true;
        try {
          const done = await work();
          await leased();
          return done;
        } finally {
          transacting = false;
        }
      },
    },
    { now: () => new Date(0), sleep: async () => {} },
    logger,
    { report },
    telemetry,
  );

  return {
    loop,
    async processOnce() {
      await loop.processDue();
      await loop.idle();
    },
    report,
    error,
    telemetry,
    stored: () => stored,
    transacting: () => transacting,
    settledElsewhere: () => {
      stored = new Item(MAX_TRIES, 'done', false, 7);
    },
  };
};

describe('JobLoop', () => {
  it('schedules a retry on what a failed attempt saved, not on the job it started from', async () => {
    const loop = looping(new Item(0, 'pending', false), async (item, save) => {
      save(item.spending(5));
      throw new Error('The code host did not answer.');
    });

    await loop.processOnce();

    expect(loop.stored()).toMatchObject({ state: 'pending', spent: 5 });
  });

  it('leaves the job as it is when the process saved it itself', async () => {
    const loop = looping(new Item(0, 'pending', false), async (item, save) => {
      save(item.spending(5));

      return null;
    });

    await loop.processOnce();

    expect(loop.stored()).toMatchObject({ state: 'leased', spent: 5 });
    expect(loop.error).not.toHaveBeenCalled();
  });

  it('waits until idle for a job another caller is still leasing', async () => {
    let committed = () => {};
    const committing = new Promise<void>((resolve) => {
      committed = resolve;
    });
    const looped = looping(
      new Item(0, 'pending', false),
      async (item) => new Item(item.attempts, 'done', false),
      () => committing,
    );

    const ticking = looped.loop.processDue();
    const idle = looped.loop.idle();
    committed();
    await idle;

    expect(looped.stored()).toMatchObject({ state: 'done' });
    await ticking;
  });

  it('fails idle when a running job fails outside its own handling', async () => {
    const looped = looping(new Item(0, 'pending', true), async () => {
      throw new Error('The code host did not answer.');
    });
    looped.report.mockImplementation(() => {
      throw new Error('The error tracker did not answer.');
    });

    await looped.loop.processDue();

    await expect(looped.loop.idle()).rejects.toThrow(
      'The error tracker did not answer.',
    );
  });

  it('processes each job in a span with the ids of the job', async () => {
    const loop = looping(new Item(0, 'pending', false), async (item) =>
      item.scheduleRetry(),
    );

    await loop.processOnce();

    expect(loop.telemetry.started).toEqual([
      {
        name: 'Judging runs',
        ids: { workspaceId: 'workspace-1', runId: 'run-1' },
      },
    ]);
  });

  it('reports a job it dead-letters because it kept being interrupted, with its ids', async () => {
    const loop = looping(
      new Item(MAX_TRIES, 'pending', false),
      async (item) => item,
    );

    await loop.processOnce();

    expect(loop.stored().state).toBe('dead-lettered');
    expect(loop.report).toHaveBeenCalledExactlyOnceWith(
      new Error(
        'Judging runs: dead-lettered a job that kept being interrupted',
      ),
      {
        source: 'Judging runs',
        workspaceId: 'workspace-1',
        runId: 'run-1',
      },
    );
  });

  it('keeps what settles a job at the last look, and gives it up when nothing does', async () => {
    const settled = async (item: Item) =>
      new Item(item.attempts, 'done', false);
    const failing = async () => {
      throw new Error('The database did not answer.');
    };
    const interrupted = new Item(MAX_TRIES, 'pending', false);
    const onItsLast = new Item(0, 'pending', true);

    for (const [start, last, state, outcome, looksFailed] of [
      [interrupted, settled, 'done', 'processed', 0],
      [interrupted, async () => null, 'dead-lettered', 'dead_lettered', 0],
      [interrupted, failing, 'dead-lettered', 'dead_lettered', 1],
      [onItsLast, settled, 'done', 'processed', 0],
      [onItsLast, async () => null, 'dead-lettered', 'dead_lettered', 0],
      [onItsLast, failing, 'dead-lettered', 'dead_lettered', 1],
    ] as const) {
      const looped = looping(start, failing, async () => {}, last);

      await looped.processOnce();

      expect(looped.stored().state).toBe(state);
      expect(looped.report).toHaveBeenCalledTimes(state === 'done' ? 0 : 1);
      expect(
        looped.telemetry.counted.map(
          (each) => each.attributes?.['spotlight.job.outcome'],
        ),
      ).toEqual([outcome]);
      expect(
        looped.error.mock.calls.filter(
          ([, message]) =>
            message === 'Judging runs: looking at a job for the last time',
        ),
      ).toHaveLength(looksFailed);
    }
  });

  it('looks for the last time while no transaction is open, so a failed query ends none', async () => {
    const seen: boolean[] = [];
    const looped = looping(
      new Item(MAX_TRIES, 'pending', false),
      async (item) => item,
      async () => {},
      async () => {
        seen.push(looped.transacting());
        return null;
      },
    );

    await looped.processOnce();

    expect(seen).toEqual([false]);
  });

  it('leaves a job alone that another server settled during the last look', async () => {
    const start = new Item(MAX_TRIES, 'pending', false);

    for (const last of [
      async () => null,
      async (item: Item) => new Item(item.attempts, 'done', false),
    ]) {
      const looped = looping(
        start,
        async (item) => item,
        async () => {},
        last,
        () => {
          looped.settledElsewhere();
          throw STALE;
        },
      );

      await looped.processOnce();

      expect(looped.stored().spent).toBe(7);
      expect(looped.report).not.toHaveBeenCalled();
      expect(looped.telemetry.counted).toMatchObject([
        { attributes: { 'spotlight.job.outcome': 'stale' } },
      ]);
    }
  });

  it('counts each outcome by source, without ids', async () => {
    const processed = looping(new Item(0, 'pending', false), async (item) =>
      item.scheduleRetry(),
    );
    const failing = looping(new Item(0, 'pending', true), async () => {
      throw new Error('the model did not answer');
    });

    await processed.processOnce();
    await failing.processOnce();

    expect(processed.telemetry.counted).toEqual([
      {
        metric: 'spotlight.jobs',
        attributes: {
          'spotlight.job.source': 'Judging runs',
          'spotlight.job.outcome': 'processed',
        },
      },
    ]);
    expect(failing.telemetry.counted).toEqual([
      {
        metric: 'spotlight.jobs',
        attributes: {
          'spotlight.job.source': 'Judging runs',
          'spotlight.job.outcome': 'dead_lettered',
        },
      },
    ]);
  });

  it('keeps a failure that it retries only in the logs', async () => {
    const failure = new Error('the model did not answer');
    const loop = looping(new Item(0, 'pending', false), async () => {
      throw failure;
    });

    await loop.processOnce();

    expect(loop.stored().state).toBe('pending');
    expect(loop.error).toHaveBeenCalledOnce();
    expect(loop.report).not.toHaveBeenCalled();
  });

  it('reports the failure that dead-letters the job', async () => {
    const failure = new Error('the model did not answer');
    const loop = looping(new Item(0, 'pending', true), async () => {
      throw failure;
    });

    await loop.processOnce();

    expect(loop.stored().state).toBe('dead-lettered');
    expect(loop.report).toHaveBeenCalledExactlyOnceWith(
      failure,
      expect.objectContaining({ source: 'Judging runs', runId: 'run-1' }),
    );
  });

  describe('while the job waits', () => {
    const waiting = async (item: Item): Promise<Item> =>
      item.waitJob(new Date(0));

    it('saves the job its process put back to wait, without counting the attempt or an error', async () => {
      const loop = looping(new Item(1, 'pending', false), waiting);

      await loop.processOnce();

      expect(loop.stored()).toMatchObject({
        state: 'pending',
        attempts: 1,
        waitingSince: new Date(0),
      });
      expect(loop.error).not.toHaveBeenCalled();
      expect(loop.report).not.toHaveBeenCalled();
      expect(loop.telemetry.counted).toEqual([
        {
          metric: 'spotlight.jobs',
          attributes: {
            'spotlight.job.source': 'Judging runs',
            'spotlight.job.outcome': 'processed',
          },
        },
      ]);
    });

    it('never runs out of attempts however often it waits', async () => {
      const loop = looping(new Item(0, 'pending', true), waiting);

      for (let round = 0; round <= MAX_TRIES; round += 1) {
        await loop.processOnce();
      }

      expect(loop.stored()).toMatchObject({ state: 'pending', attempts: 0 });
    });
  });
});
