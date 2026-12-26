import type {
  CreateTeamJudgeCommand,
  DeleteTeamJudgeCommand,
  UpdateTeamJudgeCommand,
} from '@configuration/application/commands/team-judge.commands';
import { judgeOptionOf } from '@configuration/application/mappers/judge-profile-option';
import {
  judgeProblem,
  TeamJudgeMapper,
} from '@configuration/application/mappers/team-judge.mapper';
import type { StationReferences } from '@configuration/application/services/station-references.service';
import type { JudgeProfileOption } from '@configuration/domain/aggregates/team-judge.aggregate';
import { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import { InvalidTeamJudgeError } from '@configuration/domain/exceptions/invalid-team-judge.error';
import { TeamJudgeAlreadyExistsError } from '@configuration/domain/exceptions/team-judge-already-exists.error';
import { TeamJudgeVersionConflictError } from '@configuration/domain/exceptions/team-judge-version-conflict.error';
import type { HarnessProfileRepository } from '@configuration/domain/repositories/harness-profile.repository';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import type { JudgeHarnessCheck } from '@configuration/domain/services/judge-harness-check';
import { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import {
  forbiddenTo,
  type Invalid,
  type ResourceCreated,
  type ResourceDeleted,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type {
  IdempotentCreate,
  IdempotentCreatesPort,
} from '@shared-kernel/application/ports/idempotent-creates.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { createIdempotently } from '@shared-kernel/application/services/create-idempotently';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { IdempotencyKey } from '@shared-kernel/domain/value-objects/idempotency-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const invalid = (error: InvalidTeamJudgeError): Invalid => ({
  outcome: 'invalid',
  problems: [judgeProblem(error.field, error.because)],
});

const profileKeysOf = async (
  profiles: HarnessProfileRepository,
  teamId: TeamId,
): Promise<readonly JudgeProfileOption[]> =>
  (await profiles.ofTeam(teamId)).map(judgeOptionOf);

export class CreateTeamJudgeHandler implements CommandHandlerPort<
  CreateTeamJudgeCommand,
  ResourceCreated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly profiles: HarnessProfileRepository,
    private readonly stationReferences: StationReferences,
    private readonly harnesses: JudgeHarnessCheck,
    private readonly judges: TeamJudgeRepository,
    private readonly creates: IdempotentCreatesPort,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: CreateTeamJudgeCommand,
  ): Promise<ResourceCreated | null> {
    try {
      const permissions = await this.access.permissionsInWorkspaceOfTeam(
        TeamId.of(command.teamId),
        command.actor.principal,
      );

      if (!permissions) {
        return null;
      }

      if (!permissions.configures) {
        return forbiddenTo('configure');
      }

      const team = await this.teams.find(permissions.teamId);

      if (!team) {
        return null;
      }

      const parsed = TeamJudgeMapper.parse(command.definition);

      if (!parsed.ok) {
        return { outcome: 'invalid', problems: parsed.problems };
      }

      const create: IdempotentCreate = {
        by: command.actor.principal.toString(),
        key: IdempotencyKey.of(command.idempotencyKey),
        request: {
          teamJudge: 'create',
          teamId: command.teamId,
          definition: command.definition,
        },
      };

      try {
        return await this.transaction.inTransaction(() =>
          createIdempotently(this.creates, create, async () => {
            await this.stationReferences.lock(team.id);

            const created = TeamJudge.set({
              id: TeamJudgeId.of(this.ids.generate()),
              teamId: team.id,
              choice: parsed.choice,
              profiles: await profileKeysOf(this.profiles, team.id),
              harnesses: this.harnesses,
              by: ChangeActor.of(command.actor, team.workspaceId),
            });

            await this.judges.save(created);

            return created.id.value;
          }),
        );
      } catch (error) {
        if (error instanceof InvalidTeamJudgeError) {
          return invalid(error);
        }

        if (error instanceof TeamJudgeAlreadyExistsError) {
          return { outcome: 'already-exists', address: team.key };
        }

        throw error;
      }
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}

export class UpdateTeamJudgeHandler implements CommandHandlerPort<
  UpdateTeamJudgeCommand,
  ResourceUpdated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly profiles: HarnessProfileRepository,
    private readonly stationReferences: StationReferences,
    private readonly harnesses: JudgeHarnessCheck,
    private readonly judges: TeamJudgeRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: UpdateTeamJudgeCommand,
  ): Promise<ResourceUpdated | null> {
    const id = TeamJudgeId.of(command.judgeId);

    try {
      const existing = await this.judges.withId(id);
      const permissions = existing
        ? await this.access.permissionsInWorkspaceOfTeam(
            existing.teamId,
            command.actor.principal,
          )
        : null;

      if (!existing || !permissions) {
        return null;
      }

      if (!permissions.configures) {
        return forbiddenTo('configure');
      }

      existing.assertVersion(command.expectedVersion);

      const parsed = TeamJudgeMapper.parse(command.definition);

      if (!parsed.ok) {
        return { outcome: 'invalid', problems: parsed.problems };
      }

      await this.transaction.inTransaction(async () => {
        await this.stationReferences.lock(existing.teamId);

        await this.judges.save(
          existing.update(
            {
              choice: parsed.choice,
              profiles: await profileKeysOf(this.profiles, existing.teamId),
              harnesses: this.harnesses,
            },
            ChangeActor.of(command.actor, permissions.workspaceId),
          ),
        );
      });

      return { outcome: 'updated', id: id.value };
    } catch (error) {
      if (error instanceof TeamJudgeVersionConflictError) {
        const current = await this.judges.withId(id);

        return current
          ? { outcome: 'version-conflict', currentVersion: current.version }
          : null;
      }

      if (error instanceof InvalidTeamJudgeError) {
        return invalid(error);
      }

      rethrowAsApplicationError(error);
    }
  }
}

export class DeleteTeamJudgeHandler implements CommandHandlerPort<
  DeleteTeamJudgeCommand,
  ResourceDeleted | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly judges: TeamJudgeRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: DeleteTeamJudgeCommand,
  ): Promise<ResourceDeleted | null> {
    const id = TeamJudgeId.of(command.judgeId);

    try {
      const existing = await this.judges.withId(id);
      const permissions = existing
        ? await this.access.permissionsInWorkspaceOfTeam(
            existing.teamId,
            command.actor.principal,
          )
        : null;

      if (!existing || !permissions) {
        return null;
      }

      if (!permissions.configures) {
        return forbiddenTo('configure');
      }

      existing.assertVersion(command.expectedVersion);

      await this.transaction.inTransaction(() =>
        this.judges.save(
          existing.delete(
            ChangeActor.of(command.actor, permissions.workspaceId),
          ),
        ),
      );

      return { outcome: 'deleted' };
    } catch (error) {
      if (error instanceof TeamJudgeVersionConflictError) {
        const current = await this.judges.withId(id);

        return current
          ? { outcome: 'version-conflict', currentVersion: current.version }
          : null;
      }

      rethrowAsApplicationError(error);
    }
  }
}
