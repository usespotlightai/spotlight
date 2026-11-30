import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface FailedToolCall {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
  readonly failedAt: Date;
  readonly tool: string;
  readonly command: string | null;
  readonly errorKind: string;
  readonly errorLine: string;
  readonly calls: number;
  readonly output: string | null;
  readonly stepsAfter: number;
  readonly costAfter: SpentCost | null;
}

export interface ReadRun {
  readonly beganAt: Date;
  readonly attempts: number;
  readonly unread: number;
}

export type ToolCallsRead =
  | {
      readonly kind: 'read';
      readonly runs: readonly ReadRun[];
      readonly failures: readonly FailedToolCall[];
    }
  | {
      readonly kind: 'cut';
      readonly cap: { readonly most: number; readonly of: 'runs' };
    }
  | { readonly kind: 'undigested' };
