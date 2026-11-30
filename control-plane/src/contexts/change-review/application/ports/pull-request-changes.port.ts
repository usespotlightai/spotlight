import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const PULL_REQUEST_CHANGES = Symbol('PULL_REQUEST_CHANGES');

export interface PulledHunk {
  readonly repository: string | null;
  readonly path: string;
  readonly index: number;
  readonly header: string;
  readonly lines: readonly string[];
}

/**
 * The change some stacks hold. `pushed` says whether a person pushed any of
 * them, so the change holds their fixes, rather than the run's own stacks
 * showing the change as the agent made it.
 */
export interface PulledChange {
  readonly hunks: readonly PulledHunk[];
  readonly pushed: boolean;
}

export interface PullRequestChangesPort {
  referenceStacks(runId: RunId): Promise<readonly string[]>;
  changeOf(stackIds: readonly string[]): Promise<PulledChange | null>;
}
