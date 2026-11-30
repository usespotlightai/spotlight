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

interface ToolCallsReadCap {
  readonly most: number;
  readonly of: 'runs' | 'runs without a digest' | 'unread run attempts';
}

export type ToolCallsRead =
  | {
      readonly kind: 'read';
      readonly attempts: number;
      readonly unread: number;
      readonly failures: readonly FailedToolCall[];
    }
  | { readonly kind: 'cut'; readonly cap: ToolCallsReadCap };
