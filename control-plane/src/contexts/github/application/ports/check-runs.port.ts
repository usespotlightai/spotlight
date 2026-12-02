import type {
  CheckRunState,
  HeadChecksState,
} from '@github/domain/services/head-checks';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface FailedCheckDto {
  readonly name: string;
  readonly conclusion: string;
  readonly url: string | null;
  readonly step: string | null;
  readonly summary: string | null;
  readonly log: string | null;
}

interface CheckRunDto {
  readonly name: string;
  readonly state: CheckRunState;
  readonly status: string;
  readonly conclusion: string | null;
  readonly url: string | null;
}

export interface HeadStateDto {
  readonly commit: string;
  readonly state: HeadChecksState;
  readonly checks: readonly CheckRunDto[];
}

export interface HeadChecksDto extends HeadStateDto {
  readonly failed: readonly FailedCheckDto[];
}

export const CHECK_RUNS = Symbol('CHECK_RUNS');

export interface CheckRunsPort {
  onHead(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<HeadChecksDto>;

  /** The state of the checks on the head commit of a pull request, without the steps and logs of the failed ones. */
  headState(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<HeadStateDto>;

  failedInSuite(
    workspaceId: WorkspaceId,
    repository: Repository,
    suite: number,
  ): Promise<readonly FailedCheckDto[]>;
}
