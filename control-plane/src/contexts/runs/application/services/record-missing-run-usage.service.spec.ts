import type { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import type { RunUsageWriterPort } from '@runs/application/ports/run-usage-writer.port';
import { RecordMissingRunUsage } from '@runs/application/services/record-missing-run-usage.service';
import {
  RunUsage,
  UnknownRunUsage,
  type UnknownUsageReason,
} from '@runs/domain/value-objects/run-usage.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-28T12:00:00Z');

interface Lease {
  readonly notedBefore: Date;
  readonly at: Date;
}

interface Failing {
  readonly recording?: readonly string[];
  readonly unknown?: ReadonlyMap<string, Error>;
  readonly unannounced?: ReadonlyMap<string, Error>;
  readonly notEnded?: readonly string[];
  readonly swept?: number;
}

const job = (due: readonly RunId[], failing: Failing = {}) => {
  let now = NOW;
  const waiting = new Map(due.map((run) => [run.value, 0]));
  const leases: Lease[] = [];
  const recorded: string[] = [];
  const unknown: { runId: string; reason: UnknownUsageReason }[] = [];
  const unannounced: { runId: string; usage: UnknownRunUsage }[] = [];
  const sweeps: { at: Date; overlapMs: number; max: number }[] = [];
  const error = vi.fn();
  const warn = vi.fn();
  const usages = partial<RunUsageWriterPort>({
    sweepEndedWithoutUsage: async (at, overlapMs, max) => {
      sweeps.push({ at, overlapMs, max });

      return Math.min(failing.swept ?? 0, max);
    },
    recordUnannounced: async (run, usage) => {
      const cause = failing.unannounced?.get(run.value);

      if (cause) {
        throw cause;
      }

      unannounced.push({ runId: run.value, usage });
      waiting.delete(run.value);

      return 'recorded';
    },
    leaseDue: async (notedBefore, at, max) => {
      leases.push({ notedBefore, at });
      const leased = [...waiting.entries()].slice(0, max);

      return leased.map(([run, attempts]) => {
        waiting.set(run, attempts + 1);

        return { runId: RunId.of(run), attempts: attempts + 1 };
      });
    },
  });
  const recording = partial<RecordRunUsage>({
    recordUsageOf: async (run) => {
      if (failing.recording?.includes(run.value)) {
        throw new Error('the journal store is unavailable');
      }

      waiting.delete(run.value);

      if (failing.notEnded?.includes(run.value)) {
        return 'not-ended';
      }

      recorded.push(run.value);

      return 'recorded';
    },
    recordUnknownUsageOf: async (run, reason) => {
      const cause = failing.unknown?.get(run.value);

      if (cause) {
        throw cause;
      }

      unknown.push({ runId: run.value, reason });
      waiting.delete(run.value);

      return 'recorded';
    },
  });

  return {
    job: new RecordMissingRunUsage(
      usages,
      recording,
      { now: () => now, sleep: async () => {} },
      partial<LoggerPort>({ error, warn }),
    ),
    later: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    leases,
    recorded,
    unknown,
    unannounced,
    sweeps,
    waiting,
    error,
    warn,
  };
};

const runs = (count: number) =>
  Array.from({ length: count }, (_, index) => RunId.of(`run_${index}`));

describe('RecordMissingRunUsage', () => {
  it('records the usage of the runs due, however long ago they ended, leasing them until the usage is due again', async () => {
    const { job: missing, leases, recorded } = job(runs(2));

    await missing.processDue();

    expect(recorded).toEqual(['run_0', 'run_1']);
    expect(leases).toEqual([
      { notedBefore: new Date(NOW.getTime() - RunUsage.DUE_MS), at: NOW },
    ]);
  });

  it('sweeps for ended runs without usage on every look, overlapping the last sweep, so runs that code of an older version ended are found too', async () => {
    const { job: missing, later, sweeps } = job([]);

    await missing.processDue();
    later(60_000);
    await missing.processDue();

    expect(sweeps).toEqual([
      { at: NOW, overlapMs: RunUsage.SWEEP_OVERLAP_MS, max: 1_000 },
      {
        at: new Date(NOW.getTime() + 60_000),
        overlapMs: RunUsage.SWEEP_OVERLAP_MS,
        max: 1_000,
      },
    ]);
  });

  it('leases one page of the runs due on each look, and looks again on the next tick while pages are full', async () => {
    const { job: missing, recorded, leases, later } = job(runs(250));

    await missing.processDue();

    expect(recorded).toHaveLength(100);

    later(2_000);
    await missing.processDue();
    later(2_000);
    await missing.processDue();

    expect(recorded).toHaveLength(250);
    expect(leases).toHaveLength(3);

    later(2_000);
    await missing.processDue();

    expect(leases).toHaveLength(3);
  });

  it('sweeps again on the next tick while a sweep noted as many runs as it may', async () => {
    const { job: missing, sweeps, later } = job([], { swept: 1_000 });

    await missing.processDue();
    later(2_000);
    await missing.processDue();

    expect(sweeps).toHaveLength(2);
  });

  it('keeps recording the other runs when one cannot be recorded, and reports the failure as an error', async () => {
    const {
      job: missing,
      recorded,
      unknown,
      error,
    } = job(runs(3), { recording: ['run_1'] });

    await missing.processDue();

    expect(recorded).toEqual(['run_0', 'run_2']);
    expect(unknown).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run_1', attempts: 1 }),
      'The usage of an ended run could not be recorded, and Spotlight tries again later',
    );
  });

  it(`records the usage as unknown once recording it failed ${RunUsage.RECORDING_ATTEMPTS} times, reporting every failure as an error`, async () => {
    const {
      job: missing,
      later,
      unknown,
      error,
    } = job(runs(1), {
      recording: ['run_0'],
    });

    for (let look = 0; look < RunUsage.RECORDING_ATTEMPTS + 2; look += 1) {
      await missing.processDue();
      later(RunUsage.DUE_MS);
    }

    expect(unknown).toEqual([{ runId: 'run_0', reason: 'recording-failed' }]);
    expect(error).toHaveBeenCalledTimes(RunUsage.RECORDING_ATTEMPTS);
    expect(error).toHaveBeenLastCalledWith(
      expect.objectContaining({
        runId: 'run_0',
        attempts: RunUsage.RECORDING_ATTEMPTS,
      }),
      'The usage of an ended run could not be recorded, so Spotlight recorded it as unknown',
    );
  });

  const givenUp = async (failing: Failing) => {
    const given = job(runs(1), failing);

    for (let look = 0; look < RunUsage.RECORDING_ATTEMPTS + 2; look += 1) {
      await given.job.processDue();
      given.later(RunUsage.DUE_MS);
    }

    return given;
  };

  it('records the usage as unknown without announcing it, says so once and stops trying, where the stored run cannot be read even to record its usage as unknown', async () => {
    const { unknown, unannounced, waiting, error } = await givenUp({
      recording: ['run_0'],
      unknown: new Map([
        ['run_0', new InconsistentStateError('run', 'has no attempt')],
      ]),
    });

    expect(unknown).toEqual([]);
    expect(unannounced).toEqual([
      {
        runId: 'run_0',
        usage: UnknownRunUsage.because('recording-failed'),
      },
    ]);
    expect(waiting.has('run_0')).toBe(false);
    expect(error).toHaveBeenCalledTimes(RunUsage.RECORDING_ATTEMPTS);
    expect(error).toHaveBeenLastCalledWith(
      expect.objectContaining({ runId: 'run_0' }),
      'The stored run cannot be read, so Spotlight recorded its usage as unknown without announcing it. Announce it from the admin API once the run is repaired',
    );
    expect(error).not.toHaveBeenCalledWith(
      expect.anything(),
      'The usage of an ended run could not be recorded, so Spotlight recorded it as unknown',
    );
  });

  it('tries again later where recording the usage as unknown failed for a reason that can pass', async () => {
    const { unannounced, waiting, error } = await givenUp({
      recording: ['run_0'],
      unknown: new Map([['run_0', new Error('the database went away')]]),
    });

    expect(unannounced).toEqual([]);
    expect(waiting.has('run_0')).toBe(true);
    expect(error).toHaveBeenLastCalledWith(
      expect.objectContaining({ runId: 'run_0' }),
      'Neither the usage of an ended run nor its unknown usage could be recorded, and Spotlight tries again later',
    );
  });

  it('tries again later where the usage of a run that cannot be read could not be stored either', async () => {
    const { unannounced, waiting, error } = await givenUp({
      recording: ['run_0'],
      unknown: new Map([
        ['run_0', new InconsistentStateError('run', 'has no attempt')],
      ]),
      unannounced: new Map([['run_0', new Error('the database went away')]]),
    });

    expect(unannounced).toEqual([]);
    expect(waiting.has('run_0')).toBe(true);
    expect(error).toHaveBeenLastCalledWith(
      expect.objectContaining({ runId: 'run_0' }),
      'Neither the usage of an ended run nor its unknown usage could be recorded, and Spotlight tries again later',
    );
  });

  it('warns once where a run noted as due has not ended', async () => {
    const {
      job: missing,
      later,
      recorded,
      warn,
    } = job(runs(1), {
      notEnded: ['run_0'],
    });

    await missing.processDue();
    later(RunUsage.DUE_MS);
    await missing.processDue();

    expect(recorded).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      { runId: 'run_0' },
      'A run noted as due for its usage has not ended, so Spotlight records its usage once it ends',
    );
  });

  it('looks again only after a minute', async () => {
    const { job: missing, later, leases } = job([]);

    await missing.processDue();
    later(59_000);
    await missing.processDue();
    later(1_000);
    await missing.processDue();

    expect(leases).toHaveLength(2);
  });
});
