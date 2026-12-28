import type {
  GitHubDelivery,
  UnverifiedGitHubDelivery,
} from '@github/application/dto/github-delivery.dto';
import type {
  BaseChecks,
  PullRequestActivity,
} from '@github/application/dto/pull-request-activity.dto';
import type {
  CheckRunsPort,
  SuiteFailedCheckDto,
} from '@github/application/ports/check-runs.port';
import type { GitHubWebhooksPort } from '@github/application/ports/github-webhooks.port';
import type { RepositoryCollaboratorsPort } from '@github/application/ports/repository-collaborators.port';
import type { RecordsRepositoryVisibility } from '@github/application/ports/repository-visibility.port';
import type {
  WebhookEvent,
  WebhookParserPort,
} from '@github/application/ports/webhook-parser.port';
import type { WebhookSignaturePort } from '@github/application/ports/webhook-signature.port';
import {
  type Authored,
  AuthorBelonging,
} from '@github/application/services/author-belonging.service';
import type { PullRequestMergeability } from '@github/application/services/pull-request-mergeability.service';
import type { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import {
  checkFailureCauseOf,
  failedOnInfrastructure,
} from '@github/domain/services/check-failure-cause';
import { infrastructureRerunOf } from '@github/domain/services/infrastructure-rerun';
import { requiresMembership } from '@github/domain/services/pull-request-activity-policy';
import {
  isLatest,
  replacedBy,
} from '@github/domain/services/pull-request-branch';
import { AuthorAssociation } from '@github/domain/value-objects/author-association.vo';
import { GitHubInstallation } from '@github/domain/value-objects/github-installation.vo';
import { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const BOT_LOGIN = /\[bot\]$/i;

export class GitHubWebhooks implements GitHubWebhooksPort {
  private readonly belonging: AuthorBelonging;

  constructor(
    private readonly parser: WebhookParserPort,
    private readonly signature: WebhookSignaturePort,
    private readonly connections: GitHubConnectionRepository,
    private readonly sync: PullRequestSync,
    private readonly logger: LoggerPort,
    private readonly checkRuns: CheckRunsPort,
    private readonly visibilities: RecordsRepositoryVisibility,
    private readonly mergeability: PullRequestMergeability,
    collaborators: RepositoryCollaboratorsPort,
  ) {
    this.belonging = new AuthorBelonging(collaborators, logger);
  }

  verifies(delivery: UnverifiedGitHubDelivery): boolean {
    return (
      delivery.raw !== null &&
      this.signature.signs(delivery.raw, this.parser.signatureOf(delivery))
    );
  }

  idOf(delivery: GitHubDelivery): string {
    return this.parser.idOf(delivery);
  }

  async workspaceOf(delivery: GitHubDelivery): Promise<WorkspaceId | null> {
    const installation = this.installationIn(delivery);

    return installation
      ? this.connections.connectedWorkspaceOf(installation)
      : null;
  }

  async activityIn(
    delivery: GitHubDelivery,
  ): Promise<readonly PullRequestActivity[]> {
    const activities = this.parser
      .parse(delivery)
      .events.flatMap((each) =>
        each.kind === 'pull-request-activity' ? [each.activity] : [],
      );

    const read = await Promise.all(
      activities.map(async (activity) => {
        const heard = await this.withoutOutsiders(delivery, activity);

        if (!heard) {
          return null;
        }

        if (
          (await this.ranOnForkBranch(delivery, activity)) ||
          (await this.ranOnReplacedCommit(delivery, activity))
        ) {
          this.logger.info(
            {
              repository: activity.checkSuite?.repository,
              suite: activity.checkSuite?.id,
              branch: activity.branch,
              head: activity.checkSuite?.head,
            },
            'Passed over failed checks of a commit that is not the latest of the branch in the repository',
          );

          return null;
        }

        const checked = await this.withFailedChecks(delivery, heard);

        return checked && this.withAuthorBelonging(delivery, checked);
      }),
    );

    return read.filter((each) => each !== null);
  }

  // Null for a comment that nobody here may hear. Whom GitHub finds in the repository is no outsider any more.
  private async withoutOutsiders(
    delivery: GitHubDelivery,
    activity: PullRequestActivity,
  ): Promise<PullRequestActivity | null> {
    const { speaker, details, pullRequest, sentByBot } = activity;

    if (
      !speaker?.outside ||
      sentByBot ||
      !requiresMembership(activity.activity, speaker, details?.author ?? null)
    ) {
      return activity;
    }

    const workspaceId = await this.workspaceOf(delivery);

    if (
      workspaceId &&
      !(await this.belonging.outside(
        workspaceId,
        { pullRequest, login: speaker.login, byBot: false, outside: true },
        'retry',
      ))
    ) {
      return { ...activity, speaker: { ...speaker, outside: false } };
    }

    this.logger.info(
      { workspaceId: workspaceId?.value, pullRequest, login: speaker.login },
      'Passed over a comment or review of somebody outside the repository',
    );

    return null;
  }

  // GitHub lists no pull request for a suite that ran for a fork, and names the fork's branch like one of the repository.
  private async ranOnForkBranch(
    delivery: GitHubDelivery,
    { activity, pullRequest, branch, checkSuite }: PullRequestActivity,
  ): Promise<boolean> {
    if (
      activity !== 'checks-failed' ||
      nonEmpty(pullRequest) ||
      !nonEmpty(branch)
    ) {
      return false;
    }

    const workspaceId = await this.workspaceOf(delivery);

    if (!workspaceId) {
      return false;
    }

    return (
      !nonEmpty(checkSuite?.head) ||
      !isLatest(
        await this.checkRuns.branchHead(
          workspaceId,
          Repository.of(checkSuite.repository),
          branch,
        ),
        checkSuite.head,
      )
    );
  }

  // Deliveries come in any order, so GitHub says which commit is the latest: the stored one can be older than the one that failed. When GitHub cannot say, the failure counts.
  private async ranOnReplacedCommit(
    delivery: GitHubDelivery,
    { activity, pullRequest, branch, checkSuite }: PullRequestActivity,
  ): Promise<boolean> {
    if (
      activity !== 'checks-failed' ||
      !nonEmpty(pullRequest) ||
      !nonEmpty(branch) ||
      !nonEmpty(checkSuite?.head)
    ) {
      return false;
    }

    const workspaceId = await this.workspaceOf(delivery);

    if (!workspaceId) {
      return false;
    }

    try {
      return replacedBy(
        await this.checkRuns.branchHead(
          workspaceId,
          Repository.of(checkSuite.repository),
          branch,
        ),
        checkSuite.head,
      );
    } catch (error) {
      this.logger.warn(
        {
          suite: checkSuite.id,
          repository: checkSuite.repository,
          branch,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Could not read the latest commit of the branch whose checks failed',
      );

      return false;
    }
  }

  private async withAuthorBelonging(
    delivery: GitHubDelivery,
    activity: PullRequestActivity,
  ): Promise<PullRequestActivity> {
    const details = activity.details;

    if (
      !details ||
      !nonEmpty(details.author) ||
      !AuthorAssociation.of(details.authorAssociation).isOutside
    ) {
      return activity;
    }

    const workspaceId = await this.workspaceOf(delivery);
    const outside =
      !workspaceId ||
      (await this.outside(workspaceId, {
        pullRequest: activity.pullRequest,
        login: details.author,
        byBot: BOT_LOGIN.test(details.author),
        outside: true,
      }));

    return outside
      ? activity
      : {
          ...activity,
          details: { ...details, authorAssociation: 'COLLABORATOR' },
        };
  }

  private outside(
    workspaceId: WorkspaceId,
    authored: Authored,
  ): Promise<boolean> {
    return this.belonging.outside(workspaceId, authored);
  }

  // Checks that failed on GitHub's side are not the change's to fix, so they run again before they reach the line.
  private async withFailedChecks(
    delivery: GitHubDelivery,
    activity: PullRequestActivity,
  ): Promise<PullRequestActivity | null> {
    const suite = activity.checkSuite;

    if (activity.activity !== 'checks-failed' || !suite) {
      return activity;
    }

    try {
      const workspaceId = await this.workspaceOf(delivery);

      if (!workspaceId) {
        return activity;
      }

      const repository = Repository.of(suite.repository);
      const [failed, baseChecks] = await Promise.all([
        this.checkRuns.failedInSuite(workspaceId, repository, suite.id),
        this.baseChecks(workspaceId, repository, suite.base),
      ]);

      await this.namingFailedChecks(
        delivery,
        workspaceId,
        suite.id,
        failed.map((each) => each.name),
      );

      if (
        failedOnInfrastructure(failed.map((each) => each.start)) &&
        (await this.rerunningOnInfrastructure(
          delivery,
          workspaceId,
          suite.id,
          failed,
        ))
      ) {
        return null;
      }

      return {
        ...activity,
        failedChecks: failed.map(
          ({ name, step, summary, log, tests, failures, tested, start }) => ({
            name,
            step,
            summary,
            log,
            tests,
            failures,
            tested,
            cause: checkFailureCauseOf(start),
          }),
        ),
        baseChecks,
      };
    } catch (error) {
      this.logger.warn(
        {
          suite: suite.id,
          repository: suite.repository,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Could not read the failed checks of a check suite',
      );

      return activity;
    }
  }

  // Whether the checks run again later. They do not after the last run again, or when Spotlight cannot tell which runs to run again: then they reach the change.
  private async rerunningOnInfrastructure(
    delivery: GitHubDelivery,
    workspaceId: WorkspaceId,
    suite: number,
    failed: readonly SuiteFailedCheckDto[],
  ): Promise<boolean> {
    const installation = this.installationIn(delivery);
    const completed = this.completedSuite(delivery, suite);
    const runs = failed.flatMap((each) => each.workflowRun ?? []);
    const checks = failed.map((each) => each.name);

    if (!installation || !completed || runs.length === 0) {
      this.logger.warn(
        { suite, failed: checks },
        'Checks failed on GitHub before they started, and Spotlight cannot tell which runs to run again',
      );
      return false;
    }

    const rerun = infrastructureRerunOf(
      Math.max(...runs.map((each) => each.attempt)),
      completed.suite.completedAt,
    );

    if (rerun.kind === 'exhausted') {
      this.logger.warn(
        { suite, failed: checks },
        'Checks failed on GitHub before they started, after the last run again',
      );
      return false;
    }

    await this.sync.rerunAfterInfrastructureFailure(
      { installation, workspaceId },
      completed.pullRequest,
      completed.suite.head,
      {
        suite,
        runs: [...new Set(runs.map((each) => each.id))],
        checks,
        failedAt: completed.suite.completedAt,
        dueAt: rerun.at,
      },
    );

    return true;
  }

  private completedSuite(delivery: GitHubDelivery, suite: number) {
    const completed = this.parser
      .parse(delivery)
      .events.find(
        (each) =>
          each.kind === 'check-suite-completed' && each.suite.id === suite,
      );

    return completed?.kind === 'check-suite-completed' ? completed : null;
  }

  // Whether the base branch is red too tells the agent a failure may not come from its change.
  private async baseChecks(
    workspaceId: WorkspaceId,
    repository: Repository,
    base: string | null,
  ): Promise<BaseChecks | null> {
    if (!nonEmpty(base)) {
      return null;
    }

    try {
      const { commit, state, checks } = await this.checkRuns.branchState(
        workspaceId,
        repository,
        base,
      );

      return {
        branch: base,
        commit,
        state,
        failed: checks
          .filter((each) => each.state === 'failed')
          .map((each) => each.name),
      };
    } catch (error) {
      this.logger.warn(
        {
          repository: repository.value,
          branch: base,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Could not read the checks of the base branch of a pull request',
      );

      return null;
    }
  }

  // Keeps the names of the checks that the failed path already read on the stored pull request, so its card can name them without another call to GitHub.
  private async namingFailedChecks(
    delivery: GitHubDelivery,
    workspaceId: WorkspaceId,
    suite: number,
    names: readonly string[],
  ): Promise<void> {
    const installation = this.installationIn(delivery);
    const completed = this.completedSuite(delivery, suite);

    if (!installation || !completed || names.length === 0) {
      return;
    }

    try {
      await this.sync.checkSuiteCompleted(
        { installation, workspaceId },
        completed.pullRequest,
        { ...completed.suite, failed: names },
      );
    } catch (error) {
      this.logger.warn(
        {
          suite,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Could not keep the names of the failed checks of a check suite',
      );
    }
  }

  async receive(delivery: GitHubDelivery): Promise<void> {
    const installation = this.installationIn(delivery);
    const events = this.parser
      .parse(delivery)
      .events.filter((each) => each.kind !== 'pull-request-activity');

    if (!installation || events.length === 0) {
      return;
    }

    const failures: unknown[] = [];

    for (const each of events) {
      try {
        await this.attend(installation, each);
      } catch (error) {
        failures.push(error);
        this.logger.error(
          { err: error, event: each.kind },
          'Attending to what a GitHub delivery said about the workspace',
        );
      }
    }

    if (failures.length > 0) {
      throw failures[0];
    }
  }

  private async attend(
    installation: GitHubInstallation,
    event: WebhookEvent,
  ): Promise<void> {
    const workspaceId =
      await this.connections.connectedWorkspaceOf(installation);

    if (!workspaceId) {
      this.logger.info(
        {
          installation: installation.value,
          event: event.kind,
          reason: 'installation-not-connected',
        },
        'Ignored a GitHub event',
      );
      return;
    }

    const from = { installation, workspaceId };

    if (event.kind === 'installation-removed') {
      await this.connections.save(
        (await this.connections.of(workspaceId)).disconnectFrom(installation),
      );
    }

    if (event.kind === 'repository-visibility') {
      await this.visibilities.record(
        Repository.of(event.repository),
        event.visibility,
      );
    }

    if (event.kind === 'pull-request') {
      await this.sync.updateDetails(from, event.snapshot);
    }

    if (event.kind === 'review-comment') {
      const { id, inReplyToId, login, byBot, ...said } = event.comment;
      const details = {
        ...said,
        outside: await this.outside(workspaceId, {
          pullRequest: event.pullRequest,
          login,
          byBot,
          outside: said.outside,
        }),
      };

      await this.sync.commented(from, event.pullRequest, event.snapshot, {
        id,
        on: 'line',
        action: event.action,
        login,
        inReplyToId,
        byBot,
        details,
      });
    }

    if (event.kind === 'conversation-comment') {
      await this.sync.commented(from, event.pullRequest, null, {
        id: event.comment.id,
        on: 'conversation',
        action: event.action,
        login: event.comment.login,
        inReplyToId: null,
        byBot: event.comment.byBot,
        details: null,
      });
    }

    if (event.kind === 'review-thread') {
      await this.sync.threadResolved(
        from,
        event.pullRequest,
        event.snapshot,
        event.thread,
      );
    }

    if (event.kind === 'pull-request-reviewed' && event.id !== null) {
      await this.sync.reviewed(
        from,
        event.pullRequest,
        event.snapshot,
        PullRequestReview.of({
          id: event.id,
          state: event.state,
          login: event.login,
          byBot: event.byBot,
          at: event.submittedAt,
        }),
        {
          body: event.body,
          commitId: event.commitId,
          outside: nonEmpty(event.body.trim())
            ? await this.outside(workspaceId, {
                pullRequest: event.pullRequest,
                login: event.login,
                byBot: event.byBot,
                outside: event.outside,
              })
            : event.outside,
        },
      );
    }

    if (event.kind === 'pull-request-review-dismissed') {
      await this.sync.reviewDismissed(
        from,
        event.pullRequest,
        event.snapshot,
        event.id,
      );
    }

    if (event.kind === 'pull-request-closed') {
      await this.sync.closed(from, event.pullRequest, event.snapshot, {
        repository: Repository.of(event.repository),
        gitHubId: event.gitHubId,
        merge: event.merge,
        closedAt: event.closedAt,
      });
    }

    if (event.kind === 'pull-request-pushed') {
      await this.sync.pushed(from, event.snapshot, event.pullRequest, {
        repository: Repository.of(event.repository),
        head: event.head,
        baseTip: event.baseTip,
        pushedBy: event.pushedBy,
        byBot: event.byBot,
        pushedAt: event.pushedAt,
      });
    }

    if (event.kind === 'check-suite-completed') {
      await this.sync.checkSuiteCompleted(from, event.pullRequest, event.suite);
    }

    if (event.kind === 'branch-pushed') {
      await this.mergeability.baseMoved(
        from,
        Repository.of(event.repository),
        event.branch,
        event.defaultBranch,
      );
    }

    if (event.kind === 'pull-request-reopened') {
      await this.sync.reopened(from, event.pullRequest, event.snapshot, {
        repository: Repository.of(event.repository),
        gitHubId: event.gitHubId,
        reopenedAt: event.reopenedAt,
      });
    }
  }

  private installationIn(delivery: GitHubDelivery): GitHubInstallation | null {
    const installation = this.parser.parse(delivery).installation;

    return nonEmpty(installation)
      ? GitHubInstallation.parsed(installation)
      : null;
  }
}
