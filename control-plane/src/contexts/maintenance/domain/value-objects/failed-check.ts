import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface FailedCheck {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
  readonly repository: string | null;
  readonly command: string;
  readonly output: string;
}

interface ChecksReadCap {
  readonly most: number;
  readonly of: 'runs' | 'failures of one check';
}

export type ChecksRead =
  | { readonly kind: 'read'; readonly failures: readonly FailedCheck[] }
  | { readonly kind: 'cut'; readonly cap: ChecksReadCap };
