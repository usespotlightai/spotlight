import type { JudgedHunk } from '@replays/domain/services/judge-evidence';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const PULLED_CHANGES = Symbol('REPLAYS_PULLED_CHANGES');

/**
 * The hunks of a reference's stacks, and whether a person pushed any of them
 * or they are only the accepted run's own stacks.
 */
export interface PulledChange {
  readonly hunks: readonly JudgedHunk[];
  readonly pushed: boolean;
}

export interface PulledChangesPort {
  referenceStacks(run: RunId): Promise<readonly string[]>;
  changeOf(stacks: readonly string[]): Promise<PulledChange | null>;
}
