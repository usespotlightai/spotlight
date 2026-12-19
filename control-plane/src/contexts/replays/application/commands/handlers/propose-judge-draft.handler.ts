import type { ProposeJudgeDraftCommand } from '@replays/application/commands/propose-judge-draft.command';
import type { JudgeDraftProposed } from '@replays/application/dto/judge-draft-proposed.dto';
import type { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

// A person takes what Spotlight drafted from a reading off live, instead of a judge search: a config pull request in their name (R11-P2-93, R11-P2-97).
export class ProposeJudgeDraftHandler implements CommandHandlerPort<
  ProposeJudgeDraftCommand,
  JudgeDraftProposed
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly proposals: Pick<JudgeProposals, 'proposeDraft'>,
  ) {}

  async execute(
    command: ProposeJudgeDraftCommand,
  ): Promise<JudgeDraftProposed> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const station = await this.access.stationAt(access, command.stationId);

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }
      if (!station.source) {
        return { outcome: 'no-source' };
      }

      const set = await this.access.setOfStationOn(access, command.stationId);
      const proposed = await this.proposals
        .proposeDraft(set, ChangeActor.of(command.actor, station.workspaceId))
        .catch((error: unknown) => {
          if (error instanceof PullRequestOpenAtStationError) {
            return null;
          }
          throw error;
        });

      if (!proposed) {
        return { outcome: 'pull-request-open' };
      }

      if (!proposed.pullRequestId) {
        throw new InconsistentStateError(
          'judge proposal',
          'names its pull request once a person takes its draft',
        );
      }

      return {
        outcome: 'proposed',
        pullRequestId: proposed.pullRequestId.value,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
