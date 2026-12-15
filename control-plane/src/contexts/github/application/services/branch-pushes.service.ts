import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type {
  BranchPushesPort,
  PushOnBaseDto,
} from '@github/application/ports/branch-pushes.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import {
  baseMovedUnder,
  headsAgainstBase,
  type SentBack,
} from '@github/domain/services/pushes-on-base';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A pull request's branch and the base it merges into.
export interface BranchOnBase {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly branch: string;
  readonly base: string;
}

// Nothing bounds the base's work but the branch's next push: the head is read as it stands now.
const UNTIL_NOW: SentBack = { afterRunStartMs: null };

export class BranchPushes implements BranchPushesPort {
  constructor(
    private readonly pullRequests: Pick<PullRequestPort, 'mergeabilityOf'>,
    private readonly activity: BranchActivityPort,
    private readonly settings: Pick<
      RepositorySettingsPort,
      'defaultBranchNameOf'
    >,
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

    return this.against(
      { workspaceId, repository, branch, base },
      heads,
      sentBack,
    );
  }

  async onBranch(
    workspaceId: WorkspaceId,
    on: {
      readonly repository: Repository;
      readonly branch: string;
      readonly base: string | null;
    },
    heads: readonly string[],
    sentBack: SentBack,
  ): Promise<readonly PushOnBaseDto[] | null> {
    if (heads.length === 0) {
      return [];
    }

    const base =
      on.base ??
      (await this.settings.defaultBranchNameOf(workspaceId, on.repository));

    return this.against(
      { workspaceId, repository: on.repository, branch: on.branch, base },
      heads,
      sentBack,
    );
  }

  // Whether the base took work under the head since it was pushed, up to now. Null when GitHub's activity does not reach the head's push.
  async movedUnder(on: BranchOnBase, head: string): Promise<boolean | null> {
    const found = await this.against(on, [head], UNTIL_NOW);

    // Activity that does not hold the head's push yet lags it: it says nothing of the base's work since.
    return found === null || found.length === 0
      ? null
      : found.some((each) => each.baseMoved);
  }

  private async against(
    on: BranchOnBase,
    heads: readonly string[],
    sentBack: SentBack,
  ): Promise<readonly PushOnBaseDto[] | null> {
    const { workspaceId, repository } = on;
    const pushed = await this.activity.pushesTo(
      workspaceId,
      repository,
      on.branch,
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
      on.base,
      Math.min(...pushed.map((each) => each.id)),
    );

    if (onBase === null) {
      return null;
    }

    const against = headsAgainstBase(heads, pushed, onBase, sentBack);

    return Promise.all(
      against.map(async (each) => {
        if (each.baseTip === each.baseThen) {
          return { head: each.head, baseMoved: false };
        }

        const [head, base] = await Promise.all([
          this.activity.compared(
            workspaceId,
            repository,
            each.baseTip,
            each.head,
          ),
          this.activity.compared(
            workspaceId,
            repository,
            each.baseTip,
            each.baseThen,
          ),
        ]);

        return {
          head: each.head,
          baseMoved: baseMovedUnder({
            changed: head.changed,
            baseChangedAfterPush: base.changed,
          }),
        };
      }),
    );
  }
}
