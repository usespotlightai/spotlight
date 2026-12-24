import type { CheckRunStart } from '@github/domain/services/check-failure-cause';
import type {
  CheckRunState,
  HeadChecksState,
} from '@github/domain/services/head-checks';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** What a check ran on: GitHub's merge of a pull request into its base, or the pushed commit alone. */
export type TestedCommit = 'merge' | 'head';

/** The GitHub Actions workflow run of a check, and which attempt of it failed. */
export interface WorkflowRunAttempt {
  readonly id: number;
  readonly attempt: number;
}

export interface FailedCheckDto {
  readonly name: string;
  readonly conclusion: string;
  readonly url: string | null;
  readonly step: string | null;
  readonly summary: string | null;
  readonly log: string | null;
  // The failed tests its log names, and the lines that say why they failed.
  readonly tests: readonly string[];
  readonly failures: readonly string[];
  readonly tested: TestedCommit | null;
}

/** A failed check of a suite, with how it began and the workflow run it would run again in. */
export interface SuiteFailedCheckDto extends FailedCheckDto {
  readonly start: CheckRunStart;
  readonly workflowRun: WorkflowRunAttempt | null;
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

/** A check run that Spotlight itself posts on a commit, complete with its verdict. */
export interface PublishedCheckRunDto {
  readonly name: string;
  readonly head: string;
  readonly conclusion: 'success' | 'failure' | 'neutral';
  readonly title: string;
  readonly summary: string;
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

  /** The state of the checks on the latest commit of a branch, as of the base of a pull request. */
  branchState(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<HeadStateDto>;

  /** The latest commit of a branch, or null when the repository has no such branch. */
  branchHead(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<string | null>;

  failedInSuite(
    workspaceId: WorkspaceId,
    repository: Repository,
    suite: number,
  ): Promise<readonly SuiteFailedCheckDto[]>;

  // Runs again the failed jobs of a GitHub Actions workflow run, as the GitHub App, which needs the repository permission Actions: read and write.
  rerunFailedJobs(
    workspaceId: WorkspaceId,
    repository: Repository,
    run: number,
  ): Promise<void>;

  // Posts the check run on a commit of the pull request, as the GitHub App, which needs the repository permission Checks: read and write. A later run of the same name on the same commit replaces it on GitHub.
  publish(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    check: PublishedCheckRunDto,
  ): Promise<void>;
}
