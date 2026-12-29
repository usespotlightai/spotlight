import { unlessStopped } from '@shared-kernel/application/services/unless-stopped';
import { describe, expect, it } from 'vitest';

const never = new Promise<string>(() => {});

describe('unlessStopped', () => {
  it('gives what the work came to while nothing stops', async () => {
    const stopping = new AbortController().signal;

    expect(await unlessStopped(Promise.resolve('asked'), stopping)).toEqual({
      kind: 'done',
      value: 'asked',
    });
    expect(await unlessStopped(Promise.resolve('asked'), undefined)).toEqual({
      kind: 'done',
      value: 'asked',
    });
  });

  it('fails as the work fails', async () => {
    await expect(
      unlessStopped(
        Promise.reject(new Error('no answer')),
        new AbortController().signal,
      ),
    ).rejects.toThrow('no answer');
  });

  it('leaves the work once the process stops, also when it was asked to before', async () => {
    const stopping = new AbortController();
    const waiting = unlessStopped(never, stopping.signal);
    stopping.abort();

    expect(await waiting).toEqual({ kind: 'left' });
    expect(await unlessStopped(never, stopping.signal)).toEqual({
      kind: 'left',
    });
  });

  it('keeps a failure after it left to itself', async () => {
    let fail = (_error: Error): void => {};
    const work = new Promise<string>((_resolve, reject) => {
      fail = reject;
    });

    expect(await unlessStopped(work, AbortSignal.abort())).toEqual({
      kind: 'left',
    });
    // An unhandled rejection would fail the test run.
    fail(new Error('the pool is closed'));
    await new Promise((resolve) => setImmediate(resolve));
  });
});
