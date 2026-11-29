import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export type UsageRunsKept = 'any' | 'priced' | 'reads-known';

interface RunCost {
  readonly amount: number;
  readonly currency: string;
}

export interface RunTokens {
  readonly input: number | null;
  readonly output: number | null;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
}

export interface UsageRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
  readonly accepted: boolean;
  readonly cost: RunCost | null;
  readonly tokens: RunTokens;
  readonly model: string | null;
  readonly effort: string | null;
  readonly agentFingerprint: string | null;
  readonly skills: readonly string[];
  readonly skillsRead: readonly string[] | null;
}

export interface UsageStation {
  readonly id: StationId;
  readonly name: string;
}
