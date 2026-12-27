import type { TaskCorrectionDto } from '@maintenance/application/dto/maintenance.dto';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { UnknownCorrectionError } from '@maintenance/domain/exceptions/unknown-correction.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const taskCorrectionOf = (
  each: Correction,
  causeUnknown: ReadonlySet<string>,
  mayChange: boolean,
): TaskCorrectionDto => ({
  id: each.id.value,
  source: each.source,
  text: each.text,
  at: each.at.toISOString(),
  retracted: each.retracted,
  retraction: each.retraction && {
    by: each.retraction.by?.value ?? null,
    at: each.retraction.at.toISOString(),
  },
  causeUnknown: causeUnknown.has(each.id.value),
  mayChange,
});

// A correction that shows to its team, for one who may change it.
export class TeamCorrections {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly corrections: Pick<CorrectionRepository, 'find'>,
  ) {}

  async toChange(input: {
    readonly teamId: string;
    readonly correctionId: string;
    readonly viewerId: string;
  }): Promise<Correction> {
    const teamId = TeamId.of(input.teamId);
    const viewer = await this.access.forTeam(teamId, UserId.of(input.viewerId));
    const correction = firstOf(
      await this.corrections.find([CorrectionId.of(input.correctionId)]),
    );

    if (
      !correction?.teamId.equals(teamId) ||
      !correction.workspaceId.equals(viewer.workspaceId) ||
      !correction.shownToTeam
    ) {
      throw new UnknownCorrectionError(input.correctionId);
    }

    await this.access.demand(correction.teamId, viewer.by, 'retract');

    return correction;
  }
}
