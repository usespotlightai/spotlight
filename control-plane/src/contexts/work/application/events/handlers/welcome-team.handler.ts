import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { LinesNotOpenYetError } from '@work/application/errors/lines-not-open-yet.error';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TeamWelcomesPort } from '@work/application/ports/team-welcomes.port';
import { listed } from '@work/application/rendering/setup-steps';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  type TeamOrigin,
  welcomes,
} from '@work/domain/services/team-provisioning';
import { welcomeLineOf } from '@work/domain/services/welcome-line';
import { welcomeTask } from '@work/domain/services/welcome-task';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';

export interface NewTeam {
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
  readonly owner: UserId;
  readonly origin: TeamOrigin;
}

export class WelcomeTeam {
  constructor(
    private readonly teams: TeamDirectoryPort,
    private readonly lines: LineMapsPort,
    private readonly tasks: TaskRepository,
    private readonly welcomes: TeamWelcomesPort,
    private readonly runners: RunnerReadinessPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async welcome(team: NewTeam): Promise<void> {
    // A team that is gone by now gets no lines, so there is nothing to wait for.
    if (
      !welcomes(team.origin) ||
      (await this.welcomes.welcomed(team.teamId)) ||
      !(await this.teams.find(team.teamId))
    ) {
      return;
    }

    const line = welcomeLineOf(await this.lines.ofTeam(team.teamId));

    if (!line) {
      throw new LinesNotOpenYetError(team.teamId.value);
    }

    await this.tasks.add(
      welcomeTask({
        line,
        noteBody: TaskNoteBody.of(
          listed(
            {
              platform: await this.runners.hasPlatformRunners(team.workspaceId),
              selfService: this.runners.platformPoolSelfService(),
            },
            {
              needsModelKey: await this.runners.platformPoolInjectsSecrets(
                team.workspaceId,
              ),
            },
          ),
        ),
        owner: team.owner,
        now: this.clock.now(),
        newId: () => this.ids.generate(),
      }),
    );
    await this.welcomes.record(team.teamId);
  }

  async forget(teamId: TeamId): Promise<void> {
    await this.welcomes.forget(teamId);
  }
}
