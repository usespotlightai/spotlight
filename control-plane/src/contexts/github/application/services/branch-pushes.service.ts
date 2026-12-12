import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type {
  BranchPushesPort,
  PushOnBaseDto,
} from '@github/application/ports/branch-pushes.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import {
  headsAgainstBase,
  type SentBack,
} from '@github/domain/services/pushes-on-base';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class BranchPushes implements BranchPushesPort {
  constructor(
    private readonly pullRequests: Pick<PullRequestPort, 'mergeabilityOf'>,
    private readonly activity: BranchActivityPort,
  ) {}

  async onBase(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    heads: readonly string[],
    sentBack: SentBack,
  ): Promise<readonly PushOnBaseDto[] | null> {
    const repository = pullRequest.repository;
    const number = pullRequest.number;

    if (heads.length === 0 || !repository || number === null) {
      return [];
    }

    const { branch, base } = await this.pullRequests.mergeabilityOf({
      workspaceId,
      repository,
      number,
    });

    if (!nonEmpty(branch) || !nonEmpty(base)) {
      return null;
    }

    const pushed = await this.activity.pushesTo(
      workspaceId,
      repository,
      branch,
      null,
    );

    if (pushed === null) {
      return null;
    }

    if (pushed.length === 0) {
      return [];
    }

    const onBase = await this.activity.pushesTo(
      workspaceId,
      repository,
      base,
      Math.min(...pushed.map((each) => each.id)),
    );

    if (onBase === null) {
      return null;
    }

    const against = headsAgainstBase(heads, pushed, onBase, sentBack);

    return Promise.all(
      against.map(async (each) => {
        const head = await this.activity.compared(
          workspaceId,
          repository,
          each.baseTip,
          each.head,
        );

        return {
          head: each.head,
          changed: head.changed,
          baseChangedAfterPush:
            each.baseTip === each.baseThen
              ? []
              : (
                  await this.activity.compared(
                    workspaceId,
                    repository,
                    each.baseTip,
                    each.baseThen,
                  )
                ).changed,
        };
      }),
    );
  }
}
