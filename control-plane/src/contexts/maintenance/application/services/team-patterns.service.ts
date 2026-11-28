import type { TeamViewer } from '@maintenance/application/ports/people.port';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { CorrectionPatternRepository } from '@maintenance/domain/repositories/correction-pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export interface SeenPattern {
  readonly viewer: TeamViewer;
  readonly pattern: CorrectionPattern;
}

export class TeamPatterns {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly patterns: CorrectionPatternRepository,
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
