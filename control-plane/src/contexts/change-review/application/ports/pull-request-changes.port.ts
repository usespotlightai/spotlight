import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const PULL_REQUEST_CHANGES = Symbol('PULL_REQUEST_CHANGES');

export interface PulledHunk {
  readonly repository: string | null;
  readonly path: string;
  readonly index: number;
  readonly header: string;
  readonly lines: readonly string[];
  /** Whether a person pushed the stack the hunk is from, rather than the run making it. */
  readonly pushed: boolean;
}

export interface PullRequestChangesPort {
  referenceStacks(runId: RunId): Promise<readonly string[]>;
  changeOf(stackIds: readonly string[]): Promise<readonly PulledHunk[] | null>;
}
