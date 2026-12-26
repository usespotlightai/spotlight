import { EndSilentRunners } from '@runners/application/services/end-silent-runners.service';
import {
  aRunner,
  STARTED_AT,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import { RunnerVersionConflictError } from '@runners/domain/exceptions/runner-version-conflict.error';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { describe, expect, it, vi } from 'vitest';

const later = (hours: number): Date =>
  new Date(STARTED_AT.getTime() + hours * 3_600_000);

const working = (id: string, heard = 0) =>
  aRunner({ id })
    .claim(RunnerWork.run(`run_${id}`), later(0))
    .heartbeat(later(heard));

const ending = (...open: readonly Runner[]) => {
  const stored = new Map(open.map((each) => [each.id.value, each]));
  const save = vi.fn(async (runner: Runner) => {
    stored.set(runner.id.value, runner);
  });
  const find = vi.fn(
    async (id: RunnerId): Promise<Runner | null> =>
      stored.get(id.value) ?? null,
  );
  const silentIds = vi.fn<RunnerRepository['silentIds']>(
    async (_cutoff, after, max) =>
      [...stored.values()]
        .filter(
          (each) =>
            !each.hasEnded &&
            !each.isDiscarded &&
            (after === null || each.id.value > after.value),
        )
        .map((each) => each.id)
        .slice(0, max),
  );
  const error = vi.fn();

  return {
    stored,
    save,
    find,
    silentIds,
    error,
    end: () =>
      new EndSilentRunners(
        partial<RunnerRepository>({
          silentIds,
          find,
          save,
        }),
        partial<ClockPort>({ now: () => later(30) }),
        partial<LoggerPort>({ error }),
      ).endSilent(),
  };
};

describe('EndSilentRunners', () => {
  it('ends a runner with work when Spotlight last heard from it, and lets one go that never claimed any', async () => {
    const { end, stored, silentIds } = ending(
      working('a', 2),
      aRunner({ id: 'b' }),
    );

    expect(await end()).toBe(2);

    expect(silentIds).toHaveBeenCalledWith(later(6), null, 200);
    expect(stored.get('a')?.endedAt).toEqual(later(2));
    expect(stored.get('a')?.pullEvents()).toMatchObject([{ ending: 'lost' }]);
    expect(stored.get('b')?.isDiscarded).toBe(true);
  });

  it('leaves a runner that comes back in that moment', async () => {
    const { end, save, stored } = ending(working('a'));
    save.mockImplementationOnce(async (runner) => {
      stored.set('a', working('a', 30));
      throw new RunnerVersionConflictError(runner.id.value);
    });

    expect(await end()).toBe(0);

    expect(stored.get('a')?.hasEnded).toBe(false);
  });

  it('ends the others when one cannot be read', async () => {
    const { end, find, stored, error } = ending(working('a'), working('b'));
    find.mockRejectedValueOnce(new Error('the runner has no models'));

    expect(await end()).toBe(1);

    expect(error).toHaveBeenCalledOnce();
    expect(stored.get('a')?.hasEnded).toBe(false);
    expect(stored.get('b')?.hasEnded).toBe(true);
  });

  it('goes on past a whole page of runners that cannot be read, and takes one page at once otherwise', async () => {
    const page = (prefix: string) =>
      Array.from({ length: 200 }, (_, at) =>
        working(`${prefix}${String(at).padStart(3, '0')}`),
      );
    const { end, find, stored, silentIds } = ending(
      ...page('a'),
      ...page('b'),
      working('c'),
    );
    find.mockImplementation(async (id) => {
      if (id.value.startsWith('a')) {
        throw new Error('the runner has no models');
      }
      return stored.get(id.value) ?? null;
    });

    expect(await end()).toBe(200);

    expect(silentIds).toHaveBeenCalledTimes(2);
    expect(stored.get('c')?.hasEnded).toBe(false);
    expect(await end()).toBe(1);
    expect(stored.get('c')?.hasEnded).toBe(true);
  });

  it('does not count a runner that something else ended in that moment', async () => {
    const { end, find, save } = ending(working('a'));
    find.mockResolvedValueOnce(working('a').ended(later(29)));

    expect(await end()).toBe(0);

    expect(save).not.toHaveBeenCalled();
  });

  it('ends the others when one cannot be ended', async () => {
    const { end, save, stored, error } = ending(working('a'), working('b'));
    save.mockRejectedValueOnce(new Error('the database is away'));

    expect(await end()).toBe(1);

    expect(error).toHaveBeenCalledOnce();
    expect(stored.get('b')?.hasEnded).toBe(true);
  });
});
