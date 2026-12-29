import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const AGENTS = Symbol('AGENTS');

export interface TeamAgent {
  readonly id: AgentId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly key: string;
  readonly name: string;
  readonly role: string | null;
  readonly prompt: string | null;
  // Null until its team has something to run it on.
  readonly harness: HarnessId | null;
  readonly model: HarnessModel | null;
  readonly effort: Effort | null;
  readonly repositories: 'all' | readonly Repository[];
  // One that names only an integration, as in sentry, stands for all its tools.
  readonly tools: readonly Tool[];
  readonly taskPolicy: {
    // Those that the team still has.
    readonly lineIds: readonly LineId[];
    readonly file: 'propose' | 'automatic';
    readonly maxOpen: number;
  };
  readonly paused: boolean;
  // Only an active agent starts anything by itself. Each of them answers people.
  readonly standing: 'active' | 'paused' | 'at-ceiling';
  readonly managedBy: 'app' | 'terraform';
}

/** Near: its own work rests, and it still answers questions of tasks. At: it starts nothing by itself. */
export type CeilingHold = 'none' | 'near-ceiling' | 'at-ceiling';

export interface AgentsPort {
  find(id: AgentId): Promise<TeamAgent | null>;

  // What its ceiling holds back now, also while it is paused.
  ceilingHoldOf(id: AgentId): Promise<CeilingHold>;

  // Oldest first.
  ofTeam(teamId: TeamId): Promise<readonly TeamAgent[]>;

  // The case of the letters makes no difference.
  byName(workspaceId: WorkspaceId, name: string): Promise<TeamAgent | null>;

  oldestOfTeam(teamId: TeamId): Promise<TeamAgent | null>;
}
