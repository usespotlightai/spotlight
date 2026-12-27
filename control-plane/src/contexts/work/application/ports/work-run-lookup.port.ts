import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';

export const WORK_RUN_LOOKUP = Symbol('WORK_RUN_LOOKUP');

export interface RunLocation {
  readonly teamId: TeamId;
  readonly lineId: string;
  readonly lineName: string;
  readonly stationId: string;
  readonly stationName: string;
  readonly repositories: readonly Repository[];
}

interface BriefedMemory {
  readonly id: string;
  readonly key: string;
}

export interface RunLookup {
  readonly id: RunId;
  readonly harness: string;
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId | null;
  readonly check: string | null;
  readonly setups: ReadonlyMap<string, string>;
  readonly placement: RunnerPlacement;
  readonly decisions: boolean;
  readonly memories: boolean;
  readonly briefedWith: {
    readonly briefed: readonly BriefedMemory[];
    readonly omitted: readonly BriefedMemory[];
  };
  readonly working: boolean;
  readonly attempt: number;
  readonly orderedAt: Date | null;
  readonly startedAt: Date | null;
  readonly trial: boolean;
  readonly isolated: boolean;
  readonly checkouts: number;
}

export interface RunContext {
  readonly teamId: TeamId;
  readonly lineId: string | null;
  readonly stationId: string | null;
  readonly repositories: readonly Repository[];
}

export interface LeasedRunLookup extends RunContext {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId | null;
  readonly replayedTaskId: TaskId | null;
  readonly asOf: Date | null;
  readonly trial: boolean;
  readonly isolated: boolean;
  readonly plannedMemories: readonly PlannedMemorySet[];
}

export interface ReasonedStep {
  readonly index: number;
  readonly kind: 'message' | 'thought' | 'planned' | 'handover' | 'remember';
  readonly text: string;
}

export interface RunReasoning {
  readonly steps: readonly ReasonedStep[];
}

export interface FilesUnder {
  readonly folder: string;
  readonly extension: string;
}

export interface CheckoutCommit {
  /** The folder of the checkout. */
  readonly path: string;
  readonly commit: string;
}

export interface RunTurnLookup {
  readonly startedAt: Date | null;
  /** The commits its checkouts began on; empty where the turn did not report them. */
  readonly began: readonly CheckoutCommit[];
  /** The commits it left them on; empty while it works, and where it failed. */
  readonly ended: readonly CheckoutCommit[];
}

export interface WorkRunLookupPort {
  run(runId: RunId): Promise<RunLookup | null>;

  leasedBy(runId: RunId, runner: RunnerId): Promise<LeasedRunLookup | null>;

  latestTurnOf(runId: RunId): Promise<RunTurnLookup | null>;

  // What a run works with, from its line as it is now; none once a task run's station is gone.
  contextOfRun(runId: RunId): Promise<RunContext | null>;

  // For whom and where a run worked, to look back on it: also once its station is gone, then as it was ordered.
  workedFor(runId: RunId): Promise<RunContext | null>;

  locationOf(runId: RunId): Promise<RunLocation | null>;

  filesReadUnder(
    runId: RunId,
    under: FilesUnder,
  ): Promise<readonly string[] | null>;

  reasoning(
    runId: RunId,
    throughAttempt: number | null,
  ): Promise<RunReasoning | null>;
}
