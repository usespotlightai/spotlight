import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import {
  isSameEffect,
  performOnce,
  performOnceAs,
  type Settling,
} from '@shared-kernel/application/services/perform-once';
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

describe('performOnceAs', () => {
  const SENT: Effect = { ...EFFECT, request: { issue: 'ENG-13' } };

  const performing = async (settling: Settling) => {
    const effects = new InMemoryEffects();
    const performed = await performOnceAs(
      effects,
      { asked: EFFECT, sent: SENT },
      async () => 'commented',
      () => settling,
    );

    return {
      performed,
      states: [
        (await effects.find(EFFECT)).state,
        (await effects.find(SENT)).state,
      ],
    };
  };

  it('settles, releases or keeps both together', async () => {
    const performed = { kind: 'performed', result: 'commented' };

    await expect(
      performing({ kind: 'settles', stored: 'commented' }),
    ).resolves.toEqual({ performed, states: ['settled', 'settled'] });
    await expect(performing({ kind: 'releases' })).resolves.toEqual({
      performed,
      states: ['none', 'none'],
    });
    await expect(performing({ kind: 'stays-started' })).resolves.toEqual({
      performed,
      states: ['started', 'started'],
    });
  });

  it('performs nothing where what is sent was done before, and releases what was asked for', async () => {
    const effects = new InMemoryEffects();
    await performOnce(effects, SENT, async () => 'commented');

    await expect(
      performOnceAs(
        effects,
        { asked: EFFECT, sent: SENT },
        async () => {
          throw new Error('performed again');
        },
        () => ({ kind: 'releases' }),
      ),
    ).resolves.toEqual({
      kind: 'replayed',
      stored: 'commented',
      sameRequest: true,
    });
    await expect(effects.find(EFFECT)).resolves.toEqual({ state: 'none' });
  });

  it('claims one key once, so that the call does not stop itself', async () => {
    const keyed = { ...EFFECT, key: 'once-per-run' };

    await expect(
      performOnceAs(
        new InMemoryEffects(),
        { asked: keyed, sent: { ...SENT, key: 'once-per-run' } },
        async () => 'commented',
        () => ({ kind: 'releases' }),
      ),
    ).resolves.toEqual({ kind: 'performed', result: 'commented' });
  });

  it('tells effects apart by their key, or by what they ask for where they have none', () => {
    expect(isSameEffect(EFFECT, { ...EFFECT })).toBe(true);
    expect(isSameEffect(EFFECT, SENT)).toBe(false);
    expect(
      isSameEffect({ ...EFFECT, key: 'one' }, { ...SENT, key: 'one' }),
    ).toBe(true);
    expect(isSameEffect(EFFECT, { ...EFFECT, key: 'one' })).toBe(false);
  });
});
