import { ReactionDeferredError } from '@integrations/application/errors/reaction-deferred.error';
import type { DeliveryReactionsPort } from '@integrations/application/ports/delivery-reactions.port';
import type {
  GitHubHappeningsPort,
  UnreportedClose,
} from '@integrations/application/ports/github-happenings.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A merge or close that GitHub never sent a webhook for reaches no delivery, so the lines react to it here, as they would have to the delivery.
export class UnreportedCloseReactions {
  constructor(
    private readonly happenings: GitHubHappeningsPort,
    private readonly reactions: DeliveryReactionsPort,
    private readonly logger: LoggerPort,
  ) {}

  async closed(
    workspaceId: WorkspaceId,
    close: UnreportedClose,
    key: string,
  ): Promise<void> {
    const failure = await this.reactions.react(
      workspaceId,
      null,
      this.happenings.closedUnreported(close),
      key,
    );

    if (failure?.transient) {
      throw new ReactionDeferredError(failure.reason);
    }

    if (failure) {
      this.logger.warn(
        {
          workspaceId: workspaceId.value,
          pullRequest: close.pullRequest,
          reason: failure.reason,
        },
        'Work could not react to a pull request close whose webhook never came',
      );
    }
  }
}
