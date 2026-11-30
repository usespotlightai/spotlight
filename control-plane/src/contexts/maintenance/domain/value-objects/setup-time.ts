import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface SetupStepTime {
  readonly name: string;
  readonly ms: number;
}

export interface SetupTime {
  readonly setupMs: number;
  readonly wallMs: number;
  readonly steps: readonly SetupStepTime[];
}

export interface SetupRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
  readonly setup: SetupTime | null;
}

export type SetupTimesRead =
  | { readonly kind: 'read'; readonly runs: readonly SetupRun[] }
  | {
      readonly kind: 'cut';
      readonly cap: { readonly most: number; readonly of: 'runs' };
    }
  | { readonly kind: 'undigested' };
