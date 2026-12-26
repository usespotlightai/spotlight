import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type {
  Effect,
  EffectsPort,
} from '@shared-kernel/application/ports/effects.port';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { mayHaveActed } from '@shared-kernel/domain/services/may-have-acted';

export type Settling =
  | { readonly kind: 'settles'; readonly stored: unknown }
  | { readonly kind: 'releases' }
  | { readonly kind: 'stays-started' };

const sentNothing = (error: unknown): boolean => {
  if (error instanceof UpstreamError) {
    return !mayHaveActed(error.status);
  }

  return (
    (error instanceof ApplicationError || error instanceof DomainError) &&
    error.kind !== 'internal'
  );
};

const settlingOfError = (error: unknown): Settling =>
  sentNothing(error) ? { kind: 'releases' } : { kind: 'stays-started' };

export type PerformedOnce<T> =
  | { readonly kind: 'performed'; readonly result: T }
  | {
      readonly kind: 'replayed';
      readonly stored: unknown;
      readonly sameRequest: boolean;
    }
  | { readonly kind: 'may-have-taken-effect' };

export const performOnce = async <T>(
  effects: EffectsPort,
  effect: Effect,
  perform: () => Promise<T>,
  settling: (result: T) => Settling = (result) => ({
    kind: 'settles',
    stored: result,
  }),
): Promise<PerformedOnce<T>> => {
  const earlier = await effects.claim(effect);

  if (earlier.state === 'settled') {
    return {
      kind: 'replayed',
      stored: earlier.result,
      sameRequest: earlier.sameRequest,
    };
  }

  if (earlier.state === 'started') {
    return { kind: 'may-have-taken-effect' };
  }

  let result: T;

  try {
    result = await perform();
  } catch (error) {
    if (settlingOfError(error).kind === 'releases') {
      await effects.release(effect);
    }
    throw error;
  }

  const settles = settling(result);

  if (settles.kind === 'settles') {
    await effects.settle(effect, settles.stored);
  } else if (settles.kind === 'releases') {
    await effects.release(effect);
  }

  return { kind: 'performed', result };
};

/** Whether both are the same effect: they share a key, or neither has one and they ask for the same. */
export const isSameEffect = (one: Effect, other: Effect): boolean =>
  one.scope === other.scope &&
  one.key === other.key &&
  (one.key !== null ||
    canonicalJson(one.request) === canonicalJson(other.request));

/** For a call that was asked for as one effect and is sent as another. Both settle, stay started or are released together. If what is sent was done before, or may have been, nothing is performed and what was asked for is released. */
export const performOnceAs = async <T>(
  effects: EffectsPort,
  { asked, sent }: { readonly asked: Effect; readonly sent: Effect },
  perform: () => Promise<T>,
  settling: (result: T) => Settling,
): Promise<PerformedOnce<T>> => {
  // Claimed twice, the same effect would stop itself.
  if (isSameEffect(asked, sent)) {
    return performOnce(effects, asked, perform, settling);
  }

  const performed = await performOnce(
    effects,
    asked,
    () => performOnce(effects, sent, perform, settling),
    (inner) =>
      inner.kind === 'performed'
        ? settling(inner.result)
        : { kind: 'releases' },
  );

  return performed.kind === 'performed' ? performed.result : performed;
};
