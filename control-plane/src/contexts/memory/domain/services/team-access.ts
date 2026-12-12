import { TeamNotFoundError } from '@memory/domain/exceptions/team-not-found.error';
import type { RunContext } from '@memory/domain/value-objects/run-context';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface TeamViewer {
  readonly workspaceId: WorkspaceId;
  readonly by: UserId;
}

export interface TeamTask {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId | null;
}

export class TeamAccess {
  private constructor(
    readonly teamId: TeamId,
    readonly workspaceId: WorkspaceId,
    readonly by: UserId,
  ) {}

  static onTeam(teamId: TeamId, viewer: TeamViewer | null): TeamAccess {
    if (!viewer) {
      throw new TeamNotFoundError(teamId.value);
    }

    return new TeamAccess(teamId, viewer.workspaceId, viewer.by);
  }

  includes(memory: StandingMemory): boolean {
    return (
      memory.scope.teamId.equals(this.teamId) &&
      memory.workspaceId.equals(this.workspaceId)
    );
  }

  reviews(task: TeamTask): boolean {
    return (
      task.workspaceId.equals(this.workspaceId) &&
      task.teamId?.equals(this.teamId) === true
    );
  }

  sees(runContext: RunContext): boolean {
    return runContext.teamId.equals(this.teamId);
  }
}
