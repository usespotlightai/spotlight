import type { WarmSandboxKeepingPort } from '@runs/application/ports/warm-sandbox-keeping.port';
import { WarmSandboxKeeping } from '@runs/application/services/warm-sandbox-keeping.service';
import type { KeptWarmSandbox } from '@runs/domain/services/warm-sandbox-demand';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { warmLineOf } from '@runs/domain/value-objects/warm-line.fake-spec';
import type { WarmLine } from '@runs/domain/value-objects/warm-line.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-08T12:00:00.000Z');

const line = warmLineOf({ warm: 2 });

const keepingWith = (
  over: { requestFails?: boolean; retireFails?: boolean } = {},
) => {
  const sandboxes = {
    kept: vi.fn(async () => [
      {
        id: 'sandbox_old',
        lineId: line.id,
        fingerprint: WarmFingerprint.of('outdated'),
        placed: true,
      },
    ]),
    lostSince: vi.fn(async () => []),
    request: vi.fn(async () => {
      if (over.requestFails) {
        throw new Error('runners down');
      }
    }),
    retire: vi.fn(async () => {
      if (over.retireFails) {
        throw new Error('runners down');
      }
    }),
  } satisfies WarmSandboxKeepingPort;
  const logger = partial<LoggerPort>({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  });
  const keeping = new WarmSandboxKeeping(
    {
      keepingWarmSandboxes: async () => [line],
      askingForWarmSandboxes: async () => [],
      at: async () => null,
    },
    sandboxes,
    { now: () => NOW, sleep: async () => {} },
    logger,
  );

  return { keeping, sandboxes, logger };
};

const twoServers = () => {
  const kept: KeptWarmSandbox[] = [];
  const retired: string[] = [];
  const sandboxes: WarmSandboxKeepingPort = {
    kept: async () => [...kept],
    lostSince: async () => [],
    request: async ({ line: { id: lineId }, fingerprint }) => {
      const id = `sandbox_${kept.length + retired.length + 1}`;
      kept.push({ id, lineId, fingerprint, placed: true });
    },
    retire: async (id) => {
      retired.push(id);
      kept.splice(
        kept.findIndex((each) => each.id === id),
        1,
      );
    },
  };
  const stored = [warmLineOf({ id: 'line_1' }), warmLineOf({ id: 'line_2' })];
  const serverReading = (reads: (line: WarmLine) => boolean) =>
    new WarmSandboxKeeping(
      {
        keepingWarmSandboxes: async () => stored.filter(reads),
        askingForWarmSandboxes: async (lineIds) =>
          lineIds.filter((lineId) =>
            stored.some((each) => each.id.equals(lineId)),
          ),
        at: async () => null,
      },
      sandboxes,
      { now: () => NOW, sleep: async () => {} },
      partial<LoggerPort>({ error: vi.fn() }),
    );

  return {
    kept,
    retired,
    stored,
    reads: serverReading(() => true),
    cannot: serverReading((each) => each.id.value === 'line_1'),
  };
};

describe('WarmSandboxKeeping', () => {
  it('keeps the warm sandboxes of a line that one server can read and another cannot, until the line is gone', async () => {
    const { kept, retired, stored, reads, cannot } = twoServers();

    await reads.keep();
    await cannot.keep();
    await reads.keep();
    await cannot.keep();

    expect(kept.map((each) => each.id)).toEqual(['sandbox_1', 'sandbox_2']);
    expect(retired).toEqual([]);

    stored.pop();
    await cannot.keep();

    expect(retired).toEqual(['sandbox_2']);
  });

  it('retires the outdated warm sandboxes and requests the missing ones, backing off after the losses of the last 15 minutes', async () => {
    const { keeping, sandboxes } = keepingWith();

    await keeping.keep();

    expect(sandboxes.lostSince).toHaveBeenCalledWith(
      new Date(NOW.getTime() - 15 * 60_000),
    );
    expect(sandboxes.retire).toHaveBeenCalledWith('sandbox_old');
    expect(sandboxes.request).toHaveBeenCalledTimes(2);
    expect(sandboxes.request).toHaveBeenCalledWith(
      { line, fingerprint: WarmFingerprint.ofSetup(line) },
      NOW,
    );
  });

  it('goes on with the requests when a retirement fails, and reports it', async () => {
    const { keeping, sandboxes, logger } = keepingWith({ retireFails: true });

    await keeping.keep();

    expect(sandboxes.request).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { err: new Error('runners down'), sandboxId: 'sandbox_old' },
      'Retiring a warm sandbox',
    );
  });

  it('goes on with the next request when one fails, and reports it', async () => {
    const { keeping, sandboxes, logger } = keepingWith({
      requestFails: true,
    });

    await keeping.keep();

    expect(sandboxes.request).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenLastCalledWith(
      { err: new Error('runners down'), lineId: line.id.value },
      'Requesting a warm sandbox',
    );
  });
});
