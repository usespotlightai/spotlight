import type { StartCanaryCommand } from '@replays/application/commands/start-canary.command';
import {
  type CanaryDto,
  canaryDtoOf,
} from '@replays/application/dto/canaries.dto';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { StartCanary } from '@replays/application/services/start-canary.service';
import { CanaryRefusedError } from '@replays/domain/exceptions/canary-refused.error';
import { UnknownCanaryError } from '@replays/domain/exceptions/unknown-canary.error';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import {
  type Forbidden,
  forbiddenTo,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export type CanaryStarted =
  | { readonly outcome: 'started'; readonly canary: CanaryDto }
  | Forbidden;

// A person approves the config of a search's open pull request to run on a share of its station's live tasks.
export class StartCanaryHandler implements CommandHandlerPort<
  StartCanaryCommand,
  CanaryStarted
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly starting: StartCanary,
  ) {}

  async execute(command: StartCanaryCommand): Promise<CanaryStarted> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const pullRequest = await this.pullRequests.find(
        ConfigPullRequestId.of(command.pullRequestId),
      );

      if (!pullRequest || !access.sees(pullRequest.station)) {
        throw new UnknownCanaryError(command.pullRequestId);
      }
      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      const started = await this.starting.start(pullRequest.id, {
        by: 'person',
        userId: command.actor.principal.userId,
      });

      if (started.outcome === 'refused') {
        throw new CanaryRefusedError(started.reason, started.detail);
      }

      return { outcome: 'started', canary: canaryDtoOf(started.canary) };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
