import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import { performOnce } from '@shared-kernel/application/services/perform-once';
import { describe, expect, it } from 'vitest';

class Refused extends ApplicationError {
  readonly kind = 'not-allowed' as const;
}

const EFFECT: Effect = {
  scope: 'run:run_1:tool:linear.comment',
  key: null,
  request: { issue: 'ENG-12' },
};

const failingWith = async (error: Error) => {
  const effects = new InMemoryEffects();

  await expect(
    performOnce(effects, EFFECT, async () => {
      throw error;
    }),
  ).rejects.toBe(error);

  return performOnce(effects, EFFECT, async () => 'commented');
};

describe('performOnce', () => {
  it('performs an effect once, and answers a repeat with what it stored', async () => {
    const effects = new InMemoryEffects();
    let performed = 0;
    const perform = async () => {
      performed += 1;
      return 'commented';
    };

    await performOnce(effects, EFFECT, perform);

    await expect(performOnce(effects, EFFECT, perform)).resolves.toEqual({
      kind: 'replayed',
      stored: 'commented',
      sameRequest: true,
    });
    expect(performed).toBe(1);
  });

  it('may perform again after a service refused it', async () => {
    await expect(
      failingWith(new UpstreamError('comment', 'invalid', 422)),
    ).resolves.toEqual({ kind: 'performed', result: 'commented' });
  });

  it('may perform again after a refusal raised before anything was sent', async () => {
    await expect(failingWith(new Refused())).resolves.toEqual({
      kind: 'performed',
      result: 'commented',
    });
  });

  it('never performs again after an error it cannot tell anything from', async () => {
    await expect(failingWith(new Error('socket hang up'))).resolves.toEqual({
      kind: 'may-have-taken-effect',
    });
  });

  it('never performs again after a service sent no answer', async () => {
    await expect(
      failingWith(new UpstreamError('comment', 'GitHub sent no answer')),
    ).resolves.toEqual({ kind: 'may-have-taken-effect' });
  });

  it('never performs again after a server error other than 503', async () => {
    await expect(
      failingWith(new UpstreamError('comment', 'bad gateway', 502)),
    ).resolves.toEqual({ kind: 'may-have-taken-effect' });
    await expect(
      failingWith(new UpstreamError('comment', 'unavailable', 503)),
    ).resolves.toEqual({ kind: 'performed', result: 'commented' });
  });

  it('keeps the claim of an effect that answered but stays started', async () => {
    const effects = new InMemoryEffects();
    await performOnce(
      effects,
      EFFECT,
      async () => 'timed out',
      () => ({ kind: 'stays-started' }),
    );

    await expect(
      performOnce(effects, EFFECT, async () => 'commented'),
    ).resolves.toEqual({ kind: 'may-have-taken-effect' });
  });
});
