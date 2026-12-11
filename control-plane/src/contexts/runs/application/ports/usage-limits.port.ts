import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const USAGE_LIMITS = Symbol('USAGE_LIMITS');

export interface UsageLimitsPort {
  // For each of these runs whose harness's model account a usage limit holds now, when runs on it may start again (R11-P3-4).
  heldUntil(runIds: readonly RunId[]): Promise<ReadonlyMap<string, Date>>;
}
