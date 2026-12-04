import type { ForwardSessionsPort } from '@runners/application/ports/forward-sessions.port';
import { ForwardLease } from '@runners/presentation/websocket/forward-lease';
import type { ForwardStream } from '@runners/presentation/websocket/forward-stream';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TICKET = {
  sandboxId: 'sandbox_1',
  holder: 'fwd_1',
  port: 5173,
  person: 'user_ada',
};

const stream = () => partial<ForwardStream>({ close: vi.fn() });

const leaseWith = (renewed: () => Promise<{ open: boolean } | null>) => {
  const forwards = partial<ForwardSessionsPort>({
    renew: vi.fn(async () => {
      const answer = await renewed();
      return answer && { ...answer, ready: true };
    }),
    renewEvery: () => 1_000,
  });
  const emptied = vi.fn();
  const lease = new ForwardLease(
    TICKET,
    forwards,
    partial<LoggerPort>({ warn: vi.fn() }),
    emptied,
  );

  return { lease, forwards, emptied };
};

describe('ForwardLease', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renews at once, and then every renewal period while a stream is open', async () => {
    const { lease, forwards } = leaseWith(async () => ({ open: true }));
    lease.add(stream());

    await vi.advanceTimersByTimeAsync(0);
    expect(forwards.renew).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(forwards.renew).toHaveBeenCalledTimes(2);
  });

  it('closes every stream, and turns away new ones, once the lease is gone', async () => {
    const { lease, emptied } = leaseWith(async () => null);
    const first = stream();
    const second = stream();
    lease.add(first);
    lease.add(second);

    await vi.advanceTimersByTimeAsync(0);

    expect(first.close).toHaveBeenCalledWith(4410, expect.any(String));
    expect(second.close).toHaveBeenCalledWith(4410, expect.any(String));
    expect(emptied).toHaveBeenCalledTimes(1);

    const late = stream();
    lease.add(late);
    expect(late.close).toHaveBeenCalledWith(4410, expect.any(String));
  });

  it('stops renewing when its last stream leaves', async () => {
    const { lease, forwards, emptied } = leaseWith(async () => ({
      open: true,
    }));
    const only = stream();
    lease.add(only);
    await vi.advanceTimersByTimeAsync(0);

    lease.remove(only);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(forwards.renew).toHaveBeenCalledTimes(1);
    expect(emptied).toHaveBeenCalledTimes(1);
  });
});
