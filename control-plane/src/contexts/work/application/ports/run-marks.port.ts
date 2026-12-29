import type { Effect } from '@shared-kernel/application/ports/effects.port';

export const RUN_MARKS = Symbol('RUN_MARKS');

/** Keeps that a run did something, where EffectsPort finds it. */
export interface RunMarksPort {
  // With the transaction of the caller, unlike a claim of EffectsPort. Without one it is kept before this returns.
  keep(mark: Effect): Promise<void>;
}
