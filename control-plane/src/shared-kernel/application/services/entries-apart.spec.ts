import type { Resting } from '@shared-kernel/application/services/entries-apart';
import {
  entriesApart,
  FakeOutage,
} from '@shared-kernel/application/services/entries-apart.fake-spec';
import { sideBySide } from '@shared-kernel/application/services/side-by-side';
import { describe, expect, it } from 'vitest';

const MINUTE_MS = 60_000;

const keeping = (resting: Resting = {}) => {
  let now = new Date('2026-12-24T10:00:00.000Z');
  const { apart, logged, warned, reported } = entriesApart(() => now);
  const entries = apart.job('Sweep', resting);
  let tries = 0;

  return {
    entries,
    logged,
    warned,
    reported,
    tries: () => tries,
    later: (minutes: number) => {
      now = new Date(now.getTime() + minutes * MINUTE_MS);
    },
    fail: (key = 'a', error = new Error('broken')) =>
      entries.work({ key, about: { workspaceId: 'ws_1' } }, async () => {
        tries += 1;
        throw error;
      }),
  };
};

describe('entries kept apart', () => {
  it('gives back what the work of an entry gave', async () => {
    const { entries } = keeping();

    expect(await entries.work({ key: 'a' }, async () => 7)).toEqual({
      kind: 'done',
      value: 7,
    });
  });

  it('logs an entry that fails, reports it once, and goes on with the next', async () => {
    const { entries, fail, later, logged, reported } = keeping();

    expect(await fail()).toEqual({ kind: 'failed' });
    expect(await entries.work({ key: 'b' }, async () => 1)).toMatchObject({
      kind: 'done',
    });
    later(1);
    await fail();

    expect(logged).toMatchObject([
      { entry: 'a', workspaceId: 'ws_1', failures: 1 },
      { entry: 'a', workspaceId: 'ws_1', failures: 2 },
    ]);
    expect(reported).toMatchObject([
      { about: { source: 'Sweep', workspaceId: 'ws_1' } },
    ]);
  });

  it('only warns of a failure the job expects', async () => {
    const { entries, logged, reported, warned } = keeping();

    await entries.work(
      { key: 'a', expects: (error) => error instanceof RangeError },
      async () => {
        throw new RangeError('busy');
      },
    );

    expect(entries.rests('a')).toBe(true);
    expect(warned).toMatchObject([{ entry: 'a', failures: 1 }]);
    expect([...logged, ...reported]).toEqual([]);
  });

  it('tries an entry again after 1, 10 and 60 minutes, and then every hour', async () => {
    const { entries, fail, later, tries } = keeping();

    await fail();

    for (const minutes of [1, 10, 60, 60, 60]) {
      const before = tries();

      later(minutes - 0.5);
      expect(await fail()).toEqual({ kind: 'resting' });
      expect(entries.resting()).toEqual(['a']);
      later(0.5);
      expect(entries.resting()).toEqual([]);
      expect(await fail()).toEqual({ kind: 'failed' });
      expect(tries()).toBe(before + 1);
    }
  });

  it('lets no entry rest longer than the job allows', async () => {
    const { entries, fail, later } = keeping({ longestMs: 5 * MINUTE_MS });

    await fail();
    later(1);
    await fail();
    later(4.5);
    expect(entries.rests('a')).toBe(true);
    later(0.5);
    expect(entries.rests('a')).toBe(false);
  });

  it('tries an entry once more at the time it says, and lets it rest as long as usual after', async () => {
    const { entries, later } = keeping();
    const triedAgainBy = new Date('2026-12-24T10:03:00.000Z');
    const fail = () =>
      entries.work({ key: 'a', triedAgainBy }, async () => {
        throw new Error('broken');
      });

    await fail();
    later(1);
    expect(entries.rests('a')).toBe(false);
    await fail();
    later(1.5);
    expect(entries.rests('a')).toBe(true);
    later(0.5);
    expect(entries.rests('a')).toBe(false);
    await fail();
    later(59);
    expect(entries.rests('a')).toBe(true);
  });

  it('knows whose last try failed, until it works or is long gone', async () => {
    const { entries, fail, later } = keeping();

    await fail();
    later(5);
    expect(entries.failedLast('a')).toBe(true);
    later(25 * 60);
    entries.rest('b');
    expect(entries.failedLast('a')).toBe(false);
  });

  it('counts from the start once an entry worked', async () => {
    const { entries, fail, later } = keeping();

    await fail();
    later(1);
    await fail();
    later(10);
    await entries.work({ key: 'a' }, async () => undefined);
    await fail();
    later(1);

    expect(entries.rests('a')).toBe(false);
  });

  it('throws an outage, which is no failure of the entry', async () => {
    const { entries, fail, logged, reported } = keeping();

    await expect(fail('a', new FakeOutage())).rejects.toBeInstanceOf(
      FakeOutage,
    );
    expect(entries.rests('a')).toBe(false);
    expect([...logged, ...reported]).toEqual([]);
  });

  it('lets an entry rest at which an outage stopped the job 5 times, whatever it stopped at in between', async () => {
    const { fail, logged } = keeping();
    const outage = new FakeOutage();

    for (const key of ['a', 'a', 'b', 'a', 'b', 'a']) {
      await expect(fail(key, outage)).rejects.toBe(outage);
    }

    expect(await fail('a', outage)).toEqual({ kind: 'failed' });
    expect(await fail('a', outage)).toEqual({ kind: 'resting' });
    expect(logged).toMatchObject([{ entry: 'a', failures: 1 }]);
  });

  it.each([2, 10])(
    'works on the others while %i entries worked on at once each stop the job',
    async (bad) => {
      const { entries, later } = keeping();
      const names = Array.from({ length: 40 }, (_, at) => `entry_${at}`);
      const stopping = names.slice(0, bad);
      const worked = new Set<string>();
      const thrown: unknown[] = [];

      for (let pass = 0; pass < 10; pass += 1) {
        await sideBySide(
          names.filter((key) => !worked.has(key) && !entries.rests(key)),
          (key) => key,
          { inAll: 10, each: 1 },
          async (key) => {
            await entries.work({ key }, async () => {
              await Promise.resolve();
              if (stopping.includes(key)) {
                throw new FakeOutage();
              }
              worked.add(key);
            });
          },
        ).catch((error: unknown) => thrown.push(error));
        later(1);
      }

      expect(worked.size).toBe(40 - bad);
      expect(thrown.every((each) => each instanceof FakeOutage)).toBe(true);
    },
  );

  it('does not let an entry that failed before stop the others again', async () => {
    const { fail, later } = keeping();

    await fail();
    later(1);

    expect(await fail('a', new FakeOutage())).toEqual({ kind: 'failed' });
    await expect(fail('b', new FakeOutage())).rejects.toBeInstanceOf(
      FakeOutage,
    );
  });

  it('leaves an entry out until a time, or for longer each time without one', () => {
    const { entries, later } = keeping();

    entries.rest('until', new Date('2026-12-24T10:45:00.000Z'));
    entries.rest('steps');
    later(1);
    expect(entries.resting()).toEqual(['until']);
    entries.rest('steps');
    later(9);
    expect(entries.resting()).toEqual(['until', 'steps']);
    later(35);
    expect(entries.resting()).toEqual([]);
    entries.answered('steps');
    entries.rest('steps');
    later(1);
    expect(entries.resting()).toEqual([]);
  });
});
