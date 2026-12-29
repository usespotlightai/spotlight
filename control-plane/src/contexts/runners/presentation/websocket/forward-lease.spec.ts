import type { Refusal } from '@platform/access/access-rechecks';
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

const stream = () =>
  partial<ForwardStream>({
    close: vi.fn(),
    checkSession: vi.fn(async () => undefined),
  });

const leaseWith = (
  renewed: () => Promise<{ open: boolean } | null>,
  refusal: () => Refusal | null = () => null,
  again: { reattached?: boolean; confirmed?: () => boolean } = {},
) => {
  const forwards = partial<ForwardSessionsPort>({
    renew: vi.fn(async () => {
      const answer = await renewed();
      return answer && { ...answer, ready: true };
    }),
    reattach: vi.fn(async () =>
      again.reattached === true ? { open: true, ready: true } : null,
    ),
    release: vi.fn(async () => undefined),
    renewEvery: () => 1_000,
  });
  const emptied = vi.fn();
  const lease = new ForwardLease(
    TICKET,
    forwards,
    {
      refusal: async () => refusal(),
      get confirmed() {
        return again.confirmed?.() ?? true;
      },
    },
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

  it('waits with its lease while nobody can confirm the access', async () => {
    let answers = true;
    const { lease, forwards } = leaseWith(
      async () => (answers ? { open: true } : null),
      () => null,
      { reattached: true, confirmed: () => answers },
    );
    const only = stream();
    lease.add(only);
    await vi.advanceTimersByTimeAsync(0);

    answers = false;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(forwards.reattach).not.toHaveBeenCalled();
    expect(only.close).not.toHaveBeenCalled();
  });

  it('stays open with the lease it took anew', async () => {
    const { lease, forwards } = leaseWith(async () => null, undefined, {
      reattached: true,
    });
    const only = stream();
    lease.add(only);

    await vi.advanceTimersByTimeAsync(0);

    expect(forwards.reattach).toHaveBeenCalledExactlyOnceWith(TICKET);
    expect(only.close).not.toHaveBeenCalled();
  });

  it('takes no lease for a forward that ended meanwhile', async () => {
    const { lease, forwards } = leaseWith(
      async () => {
        await new Promise((done) => setTimeout(done, 100));
        return null;
      },
      undefined,
      { reattached: true },
    );
    const only = stream();
    lease.add(only);
    await vi.advanceTimersByTimeAsync(50);
    lease.remove(only);

    await vi.advanceTimersByTimeAsync(5_000);

    expect(forwards.reattach).not.toHaveBeenCalled();
  });

  it('closes every stream and lets go of the lease once the person has no access', async () => {
    let now: Refusal | null = null;
    const { lease, forwards, emptied } = leaseWith(
      async () => ({ open: true }),
      () => now,
    );
    const first = stream();
    const second = stream();
    lease.add(first);
    lease.add(second);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(first.close).not.toHaveBeenCalled();

    now = 'refused';
    await vi.advanceTimersByTimeAsync(1_000);

    expect(first.close).toHaveBeenCalledWith(4403, expect.any(String));
    expect(second.close).toHaveBeenCalledWith(4403, expect.any(String));
    expect(forwards.release).toHaveBeenCalledExactlyOnceWith(TICKET);
    expect(emptied).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(forwards.renew).toHaveBeenCalledTimes(2);
  });

  it('has each stream check its own session at every renewal', async () => {
    const { lease } = leaseWith(async () => ({ open: true }));
    const only = stream();
    lease.add(only);

    await vi.advanceTimersByTimeAsync(2_000);

    expect(only.checkSession).toHaveBeenCalledTimes(3);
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
