import type { JudgedHunk } from '@replays/domain/services/judge-evidence';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const PULLED_CHANGES = Symbol('REPLAYS_PULLED_CHANGES');

export interface PulledChangesPort {
  referenceStacks(run: RunId): Promise<readonly string[]>;
  hunksOf(stacks: readonly string[]): Promise<readonly JudgedHunk[] | null>;
}
