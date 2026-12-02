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

export interface HeadChecksDto {
  readonly commit: string;
  readonly state: HeadChecksState;
  readonly checks: readonly CheckRunDto[];
  readonly failed: readonly FailedCheckDto[];
}

export const CHECK_RUNS = Symbol('CHECK_RUNS');

export interface CheckRunsPort {
  onHead(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<HeadChecksDto>;

  failedInSuite(
    workspaceId: WorkspaceId,
    repository: Repository,
    suite: number,
  ): Promise<readonly FailedCheckDto[]>;
}
