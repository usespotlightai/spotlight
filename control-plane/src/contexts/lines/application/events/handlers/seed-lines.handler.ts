import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { LineAlreadyExistsError } from '@lines/domain/exceptions/line-already-exists.error';
import { LineRoleTakenError } from '@lines/domain/exceptions/line-role-taken.error';
import type { LineRepository } from '@lines/domain/repositories/line.repository';
import {
  BUILT_IN_LINES,
  getsBuiltInLines,
  type LineOpening,
  type TeamOrigin,
} from '@lines/domain/services/built-in-lines';
import { keyTaken } from '@lines/domain/services/line-keys';
import { roleTaken } from '@lines/domain/services/line-roles';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SEED_LINES = 'lines.seed-lines';

export interface SeededTeam {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly origin: TeamOrigin;
}

export class SeedLines {
  constructor(
    private readonly lines: LineRepository,
    private readonly teams: TeamDirectoryPort,
    private readonly ids: IdGeneratorPort,
    private readonly harness: HarnessId,
    private readonly logger: LoggerPort,
  ) {}

  async seed(team: SeededTeam): Promise<void> {
    // The deletion of a team can be heard before its creation, and then nothing would delete the lines opened here.
    if (
      !getsBuiltInLines(team.origin) ||
      !(await this.teams.find(team.teamId))
    ) {
      return;
    }

    const existing = await this.lines.ofTeam(team.teamId);

    for (const opening of BUILT_IN_LINES) {
      if (
        keyTaken(existing, opening.key) ||
        roleTaken(existing, opening.role)
      ) {
        continue;
      }

      try {
        await this.lines.add(
          Line.create({
            workspaceId: team.workspaceId,
            teamId: team.teamId,
            line: opening,
            harness: this.harness,
            newId: () => this.ids.generate(),
            by: ChangeActor.spotlight(team.workspaceId),
          }),
        );
      } catch (error) {
        if (!(
          error instanceof LineAlreadyExistsError ||
          error instanceof LineRoleTakenError
        )) {
          throw error;
        }
      }
    }

    await this.logLeftOut(team);
  }

  private async logLeftOut({ teamId }: SeededTeam): Promise<void> {
    const lines = await this.lines.ofTeam(teamId);
    const isOpen = ({ key, role }: Pick<LineOpening, 'key' | 'role'>) =>
      lines.some((each) => each.key.equals(key) && roleTaken([each], role));

    for (const { key, role } of BUILT_IN_LINES) {
      if (!isOpen({ key, role })) {
        this.logger.info(
          { teamId: teamId.value, line: key.value, role: role?.value ?? null },
          'Left out a built-in line, because the team has a line with its key or role',
        );
      }
    }
  }
}
