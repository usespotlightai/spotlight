import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface DigestedRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
}

export interface ReadRun {
  readonly beganAt: Date;
  readonly attempts: number;
  readonly unread: number;
}

export type UsageDigestRead<Item> =
  | {
      readonly kind: 'read';
      readonly runs: readonly ReadRun[];
      readonly items: readonly Item[];
    }
  | {
      readonly kind: 'cut';
      readonly cap: { readonly most: number; readonly of: 'runs' };
    }
  | { readonly kind: 'undigested' };
