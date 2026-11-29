import type { TeamViewer } from '@maintenance/application/ports/people.port';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export interface SeenPattern {
  readonly viewer: TeamViewer;
  readonly pattern: Pattern;
}

export class TeamPatterns {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly patterns: PatternRepository,
  ) {}

  async seen(input: {
    teamId: string;
    patternId: string;
    viewerId: string;
  }): Promise<SeenPattern> {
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
}
