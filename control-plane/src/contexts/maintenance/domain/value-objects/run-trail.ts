import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface SpentCost {
  readonly amount: number;
  readonly currency: string;
}

export interface CallOutput {
  readonly head: string;
  readonly omittedLines: number;
  readonly tail: string;
  readonly failureLines: readonly string[];
}

export interface TrailCall {
  readonly step: number;
  readonly server: string | null;
  readonly tool: string;
  readonly kind: string | null;
  readonly title: string;
  readonly input: string | null;
  readonly output: CallOutput | null;
  readonly failed: boolean;
  readonly startedAt: Date;
}

export interface TrailSpend {
  readonly at: Date;
  readonly session: string;
  readonly cost: SpentCost | null;
}

interface TrailSetupStep {
  readonly name: string;
  readonly ms: number;
}

export interface TrailTiming {
  readonly startedAt: Date;
  readonly readyAt: Date | null;
  readonly agentEndedAt: Date | null;
  readonly setupSteps: readonly TrailSetupStep[];
}

export interface TrailAttempt {
  readonly steps: number;
  readonly calls: readonly TrailCall[];
  readonly spending: readonly TrailSpend[];
  readonly timing: TrailTiming | null;
}

export type TrailRead =
  | { readonly kind: 'read'; readonly trail: TrailAttempt }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unbuilt'; readonly error: unknown };

export interface RecordedTaskAttempt {
  readonly runId: RunId;
  readonly attempt: number;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly taskId: TaskId;
  readonly recordedAt: Date;
}

export interface AttemptTrail extends RecordedTaskAttempt {
  readonly trail: TrailAttempt | null;
}
