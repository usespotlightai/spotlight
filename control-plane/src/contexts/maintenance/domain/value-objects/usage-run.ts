import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export type UsageRunsKept = 'any' | 'priced' | 'reads-known' | 'context-known';

// Detectors judge a station on runs a person labelled. A run that overflowed its context window is evidence of context pressure whether or not anyone labelled it.
export type UndecidedUsageRuns = 'left-out' | 'kept-when-overflowed';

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
  // Accepted or handed on; null with no verdict yet.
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
  readonly key: string;
  readonly body: string;
  readonly standing: boolean;
  readonly standingSince: Date;
}

export type MemoryReview =
  | { readonly state: 'pending'; readonly pullRequest: string | null }
  | { readonly state: 'applied'; readonly pullRequest: string }
  | {
      readonly state: 'rejected';
      readonly pullRequest: string | null;
      readonly decidedAt: Date;
      readonly heldUntil: Date;
    };
