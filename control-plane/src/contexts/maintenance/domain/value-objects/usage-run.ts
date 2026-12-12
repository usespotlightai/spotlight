import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export type UsageRunsKept = 'any' | 'priced' | 'reads-known' | 'context-known';

// Detectors judge a station on runs a person labelled. A run that overflowed its context window is evidence of context pressure whether or not anyone labelled it.
export type UnlabelledUsageRuns = 'left-out' | 'kept-when-overflowed';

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

export interface RunContext {
  // Null only for a run that overflowed before the harness reported any reading.
  readonly tokens: number | null;
  readonly window: number | null;
  // The run ended because its conversation no longer fit the window. Its tokens are the last reading before that, so they understate the use.
  readonly overflowed: boolean;
}

interface RunMemoryReach {
  readonly briefed: readonly string[];
  readonly duringRun: readonly string[];
}

export interface UsageRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
  // Whether it did its station's work: accepted, or handed on to the next station; null while nothing says.
  readonly succeeded: boolean | null;
  readonly cost: RunCost | null;
  readonly tokens: RunTokens;
  readonly context: RunContext | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly agentFingerprint: string | null;
  readonly skills: readonly string[];
  readonly skillsRead: readonly string[] | null;
  readonly tools: readonly string[];
  /** The tools among them that the run used; null when its tool uses are not all known. */
  readonly toolsUsed: readonly string[] | null;
  readonly memories: RunMemoryReach;
}

export interface UsageStation {
  readonly id: StationId;
  readonly name: string;
}

export interface UsageMemory {
  readonly id: string;
  readonly handle: string;
  readonly body: string;
  readonly active: boolean;
  readonly activeSince: Date;
}

export type MemoryReview =
  | { readonly state: 'pending' | 'approved' | 'applied' | 'lapsed' }
  | {
      readonly state: 'rejected';
      readonly decidedAt: Date;
      readonly decidedBy: UserId;
      readonly heldUntil: Date;
    };
