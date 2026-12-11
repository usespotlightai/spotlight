import { ReactionDeferredError } from '@integrations/application/errors/reaction-deferred.error';
import type { DeliveryReactionsPort } from '@integrations/application/ports/delivery-reactions.port';
import type {
  GitHubHappeningsPort,
  RefusedRerun,
} from '@integrations/application/ports/github-happenings.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Checks that GitHub failed before they started, and would not run again, reach the line as failed checks.
export class RefusedRerunReactions {
  constructor(
    private readonly happenings: GitHubHappeningsPort,
    private readonly reactions: DeliveryReactionsPort,
    private readonly logger: LoggerPort,
  ) {}

  async refused(
    workspaceId: WorkspaceId,
    refused: RefusedRerun,
    key: string,
  ): Promise<void> {
    const failure = await this.reactions.react(
      workspaceId,
      null,
      this.happenings.rerunRefused(refused),
      key,
    );

    if (failure?.transient) {
      throw new ReactionDeferredError(failure.reason);
    }

    if (failure) {
      this.logger.warn(
        {
          workspaceId: workspaceId.value,
          pullRequest: refused.pullRequest,
          reason: failure.reason,
        },
        'Work could not react to checks that GitHub would not run again',
      );
    }
  }
}
