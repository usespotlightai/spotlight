import type {
  HostedPullRequest,
  MemoryPullRequestsPort,
} from '@memory/application/ports/memory-pull-requests.port';
import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import { memoryProposalsMark } from '@memory/application/rendering/memory-commit-marks';
import { memoryFileText } from '@memory/application/rendering/memory-file-text';
import {
  memoryPullRequestBody,
  memoryPullRequestTitle,
} from '@memory/application/rendering/memory-pull-request.text';
import type {
  MemoryDraftResult,
  MemoryProposalSet,
} from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import {
  draftsOf,
  type NameInSet,
  type RepositoryDraft,
} from '@memory/domain/services/memory-drafting';
import type { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const DRAFTED_AT_ONCE = 2;

/** What came of drafting one repository. */
type Outcome =
  | {
      readonly kind: 'opened';
      readonly files: MemoryDraftResult['opened'][number];
    }
  | {
      readonly kind: 'found';
      readonly files: MemoryDraftResult['found'][number];
    }
  | {
      readonly kind: 'held';
      readonly pullRequest: MemoryDraftResult['held'][number];
    };

type Failed = MemoryDraftResult['failed'][number];

/** The branch a task's memory pull requests come from, the same in every repository. */
const memoryBranchOf = (set: MemoryProposalSet): string =>
  `spotlight/memory-${set.taskId.value.slice(0, 8)}`;

export class DraftMemoryPullRequests implements PendingJobsPort {
  readonly name = 'Drafting memory pull requests';

  readonly #loop: JobLoop<MemoryProposalSet, MemoryProposalSetId>;

  constructor(
    private readonly proposals: MemoryProposalSetRepository,
    private readonly sets: MemorySetRepository,
    private readonly pullRequests: MemoryPullRequestsPort,
    private readonly links: RunLinksPort,
    private readonly clock: ClockPort,
    transaction: TransactionPort,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
    telemetry: TelemetryPort,
  ) {
    this.#loop = new JobLoop<MemoryProposalSet, MemoryProposalSetId>(
      {
        name: this.name,
        batchSize: DRAFTED_AT_ONCE,
        due: (now) => this.proposals.nextDueJob(now),
        find: (id) => this.proposals.withId(id),
        save: (set) => this.proposals.save(set),
        keyOf: (set) => set.id,
        ids: (set) => ({
          workspaceId: set.workspaceId.value,
          taskId: set.taskId.value,
        }),
        about: (set) => ({ toWrite: set.toWrite.length }),
        process: (set) => this.drafted(set),
        stale: (error) =>
          error instanceof MemoryProposalSetVersionConflictError,
      },
      transaction,
      clock,
      logger,
      reports,
      telemetry,
    );
  }

  processDue(): Promise<void> {
    return this.#loop.processDue();
  }

  idle(): Promise<void> {
    return this.#loop.idle();
  }

  private async drafted(set: MemoryProposalSet): Promise<MemoryProposalSet> {
    const failed: Failed[] = [];
    const settled = await this.closedOut(
      await this.settledOnHost(set, failed),
      failed,
    );

    if (settled.isDiscarded) {
      return this.discarded(settled, failed);
    }

    const memorySets = await this.memorySetsOf(settled, settled.toWrite);
    const drafts = draftsOf(
      settled.toWrite,
      memorySets,
      await this.openElsewhere(settled, memorySets),
    );
    const outcomes: Outcome[] = [];

    for (const draft of drafts) {
      if (!failed.some((each) => each.repository.equals(draft.repository))) {
        await this.attempted(settled, draft.repository, failed, async () => {
          outcomes.push(await this.wrote(settled, draft));
        });
      }
    }

    const emptied: Repository[] = [];
    const left = settled.pullRequests.open.filter(
      (each) =>
        !each.held &&
        !drafts.some((draft) => draft.repository.equals(each.repository)),
    );

    for (const each of left) {
      await this.attempted(settled, each.repository, failed, async () => {
        if (await this.pushedTo(settled, each)) {
          outcomes.push({ kind: 'held', pullRequest: each });
        } else {
          emptied.push(each.repository);
        }
      });
    }

    return settled.drafted({
      opened: outcomes.flatMap((each) =>
        each.kind === 'opened' ? [each.files] : [],
      ),
      found: outcomes.flatMap((each) =>
        each.kind === 'found' ? [each.files] : [],
      ),
      held: outcomes.flatMap((each) =>
        each.kind === 'held' ? [each.pullRequest] : [],
      ),
      emptied,
      failed,
      at: this.clock.now(),
    });
  }

  /** Runs one repository's part of a drafting; a failure there is logged and drafted again later, not the others. */
  private async attempted(
    set: MemoryProposalSet,
    repository: Repository,
    failed: Failed[],
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error(
        { repository: repository.value, err: error },
        'Drafting a memory pull request failed in one repository',
      );
      this.reports.report(error, {
        source: `${this.name}: writing to one repository`,
        workspaceId: set.workspaceId.value,
        taskId: set.taskId.value,
      });
      failed.push({
        repository,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** A deleted task's set: closes any pull request a drafting opened that it never recorded, then goes. */
  private async discarded(
    set: MemoryProposalSet,
    failed: Failed[],
  ): Promise<MemoryProposalSet> {
    const repositories = (await this.memorySetsOf(set, set.proposals))
      .flatMap((each) =>
        each.writable && each.source ? [each.source.repository] : [],
      )
      .filter(
        (repository, at, all) =>
          all.findIndex((one) => one.equals(repository)) === at,
      );

    for (const repository of repositories) {
      await this.attempted(set, repository, failed, () =>
        this.pullRequests.closeOpenFrom(
          set.workspaceId,
          repository,
          set.pullRequests.branchFor(repository, memoryBranchOf(set)),
        ),
      );
    }

    if (failed.length > 0) {
      return set.drafted({
        opened: [],
        found: [],
        held: [],
        emptied: [],
        failed,
        at: this.clock.now(),
      });
    }

    return set.closedOut();
  }

  private async memorySetsOf(
    set: MemoryProposalSet,
    proposals: readonly MemoryProposalSet['proposals'][number][],
  ): Promise<MemorySet[]> {
    const teams = proposals
      .map((each) => each.scope.teamId)
      .filter(
        (teamId, at, all) => all.findIndex((one) => one.equals(teamId)) === at,
      );

    return (await Promise.all(teams.map((teamId) => this.sets.ofTeam(teamId))))
      .flat()
      .filter((each) => each.workspaceId.equals(set.workspaceId));
  }

  /** The names other tasks' open pull requests are about to add to these memory sets. */
  private async openElsewhere(
    set: MemoryProposalSet,
    memorySets: readonly MemorySet[],
  ): Promise<NameInSet[]> {
    const others = (
      await Promise.all(
        memorySets.map((each) => this.proposals.writtenTo(each.id)),
      )
    )
      .flat()
      .filter((each) => !each.id.equals(set.id));

    return others.flatMap((other) =>
      other.proposals.flatMap((each) =>
        each.state === 'opened' && each.written
          ? [{ setId: each.written.setId, name: each.written.name }]
          : [],
      ),
    );
  }

  /** Takes in each current pull request the code host merged or closed before Spotlight heard of it. */
  private async settledOnHost(
    set: MemoryProposalSet,
    failed: Failed[],
  ): Promise<MemoryProposalSet> {
    let settled = set;

    for (const each of set.pullRequests.current) {
      await this.attempted(set, each.repository, failed, async () => {
        const state = await this.pullRequests.stateOf(
          set.workspaceId,
          each.repository,
          each.number,
        );

        if (state !== 'open') {
          settled = settled.pullRequestSettled({
            url: each.url,
            merged: state === 'merged',
            at: this.clock.now(),
          });
        }
      });
    }

    return settled;
  }

  /** Closes the pull requests an earlier drafting marked closing, now that the mark is saved. */
  private async closedOut(
    set: MemoryProposalSet,
    failed: Failed[],
  ): Promise<MemoryProposalSet> {
    let closed = set;

    for (const each of set.pullRequests.closing) {
      await this.attempted(set, each.repository, failed, async () => {
        if (!set.isDiscarded && (await this.pushedTo(set, each))) {
          closed = closed.pullRequestHeld(each.url);
          return;
        }

        await this.pullRequests.close(
          set.workspaceId,
          each.repository,
          each.number,
        );
        closed = closed.pullRequestSettled({
          url: each.url,
          merged: false,
          at: this.clock.now(),
        });
      });
    }

    return closed;
  }

  /** Whether a person pushed to the pull request's branch, which Spotlight then leaves open as it is. */
  private pushedTo(
    set: MemoryProposalSet,
    pullRequest: MemoryProposalSet['pullRequests']['all'][number],
  ): Promise<boolean> {
    return this.pullRequests.heldByAPerson(
      set.workspaceId,
      pullRequest.repository,
      pullRequest.branch,
      memoryProposalsMark(set.id),
    );
  }

  /** Writes one repository's draft and notes what came of it. */
  private async wrote(
    set: MemoryProposalSet,
    draft: RepositoryDraft,
  ): Promise<Outcome> {
    const branch = set.pullRequests.branchFor(
      draft.repository,
      memoryBranchOf(set),
    );
    const drafted = await Promise.all(
      draft.files.map(async (each) => ({
        proposal: each.proposal,
        path: each.path,
        run: await this.runPage(set, each.proposal.scope.teamId, each.proposal),
      })),
    );
    const outcome = await this.pullRequests.draft({
      workspaceId: set.workspaceId,
      repository: draft.repository,
      branch,
      title: memoryPullRequestTitle(draft.files),
      body: memoryPullRequestBody(drafted),
      files: draft.files.map((each) => ({
        path: each.path,
        content: each.deletes
          ? null
          : memoryFileText(each.proposal.body.value, each.proposal.scope),
      })),
      expected: set.pullRequests.in(draft.repository)?.number ?? null,
      mark: memoryProposalsMark(set.id),
    });
    const pullRequestOf = (hosted: HostedPullRequest) => ({
      repository: draft.repository,
      branch,
      number: hosted.number,
      url: PullRequestUrl.of(hosted.url),
    });
    const writtenOf = (files: RepositoryDraft['files']) =>
      files.map((each) => ({
        proposal: each.proposal.id,
        setId: each.set.id,
        name: each.name,
      }));
    const written = writtenOf(draft.files);

    switch (outcome.kind) {
      case 'drafted':
        return {
          kind: 'opened',
          files: { pullRequest: pullRequestOf(outcome), written },
        };
      case 'settled':
        return {
          kind: 'found',
          files: {
            pullRequest: pullRequestOf(outcome),
            written: writtenOf(
              draft.files.filter((each) => outcome.carried.includes(each.path)),
            ),
            merged: outcome.merged,
          },
        };
      case 'held':
        if (!outcome.pullRequest) {
          throw new InconsistentStateError(
            'memory pull request',
            `found ${branch} holding commits Spotlight did not write, with no pull request open from it`,
          );
        }

        this.logger.warn(
          { repository: draft.repository.value, branch },
          'A person pushed to a memory pull request branch, so Spotlight leaves it as it is',
        );
        return {
          kind: 'held',
          pullRequest: pullRequestOf(outcome.pullRequest),
        };
    }
  }

  private runPage(
    set: MemoryProposalSet,
    teamId: TeamId,
    proposal: RepositoryDraft['files'][number]['proposal'],
  ): Promise<string | null> {
    return this.links.runPage(
      set.workspaceId,
      teamId,
      proposal.provenance.runId,
    );
  }
}
