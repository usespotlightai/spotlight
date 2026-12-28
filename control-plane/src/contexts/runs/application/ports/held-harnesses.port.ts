import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const HELD_HARNESSES = Symbol('HELD_HARNESSES');

// Why a harness is held: its model account met a usage limit, or its provider rejected the runner's credential.
export type HarnessHoldContract = 'usage-limit' | 'rejected-credential';

export interface HarnessHoldFact {
  readonly cause: HarnessHoldContract;
  // When the usage limit resets, or a run may start to see whether the credential works again.
  readonly until: Date;
}

export interface HeldHarnessesPort {
  // For each of these runs whose harness a hold keeps from starting now, why and until when (R11-P3-4, R11-P3-14).
  heldFor(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, HarnessHoldFact>>;
}
