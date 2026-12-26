import type { TeamViewer } from '@maintenance/application/ports/people.port';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { TeamAction } from '@maintenance/domain/exceptions/team-action-not-allowed.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export interface SeenPattern {
  readonly viewer: TeamViewer;
  readonly pattern: Pattern;
}

interface PatternRequest {
  readonly teamId: string;
  readonly patternId: string;
  readonly viewerId: string;
}

export class TeamPatterns {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly patterns: PatternRepository,
  ) {}

  async seen(input: PatternRequest): Promise<SeenPattern> {
    const teamId = TeamId.of(input.teamId);
    const viewer = await this.access.forTeam(teamId, UserId.of(input.viewerId));
    const pattern = await this.patterns.find(PatternId.of(input.patternId));

    if (
      !pattern?.teamId.equals(teamId) ||
      !pattern.workspaceId.equals(viewer.workspaceId)
    ) {
      throw new UnknownPatternError(input.patternId);
    }

    return { viewer, pattern };
  }

  // Everybody who reads the workspace sees it; only the team and the admins change it.
  async toChange(
    input: PatternRequest,
    action: TeamAction,
  ): Promise<SeenPattern> {
    const seen = await this.seen(input);

    await this.access.demand(seen.pattern.teamId, seen.viewer.by, action);

    return seen;
  }
}
