import type {
  DraftedPullRequest,
  HostedPullRequest,
  MemoryPullRequestsPort,
} from '@memory/application/ports/memory-pull-requests.port';
import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import { memoryProposalsMark } from '@memory/application/rendering/memory-commit-marks';
import {
  memoryPullRequestBody,
  memoryPullRequestTitle,
} from '@memory/application/rendering/memory-pull-request.text';
import { placementsIn } from '@memory/application/services/memory-placements';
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
  isOutdated,
  type RepositoryDraft,
} from '@memory/domain/services/memory-drafting';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import type { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import type { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import { textOfError } from '@shared-kernel/application/services/text-of-error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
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
    private readonly transaction: TransactionPort,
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
        save: (set, leased) => this.saved(set, leased?.job ?? null),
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

  /**
   * Stores what a drafting did under its lease, or when the set changed meanwhile, sees to what it left on the code
   * host.
   */
  private async saved(
    set: MemoryProposalSet,
    lease: PendingJob | null,
  ): Promise<void> {
    try {
      await this.proposals.save(set);
    } catch (error) {
      if (error instanceof MemoryProposalSetVersionConflictError) {
        await this.overtaken(set, lease);
      }
      throw error;
    }
  }

  private overtaken(
    late: MemoryProposalSet,
    lease: PendingJob | null,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.proposals.forTaskLocked(late.taskId);

      if (locked) {
        await this.proposals.save(
          locked.overtakenBy(late, lease, this.clock.now()),
        );
      } else if (late.pullRequests.current.length > 0) {
        // Its task was deleted and the set is gone: nothing else would close what this drafting opened.
        await this.proposals.add(late.leftToClose());
      }
    });
  }

  private async drafted(set: MemoryProposalSet): Promise<MemoryProposalSet> {
    const failed: Failed[] = [];
    let settled = await this.closedOut(
      await this.settledOnHost(set, failed),
      failed,
    );

    if (settled.isDiscarded) {
      return this.discarded(settled, failed);
    }

    const memorySets = await this.memorySetsOf(settled, settled.toWrite);

    settled = await this.withoutOutdated(settled, memorySets, failed);

    const placements = await placementsIn(
      { proposals: this.proposals, sets: this.sets },
      settled,
      memorySets,
    );
    const drafts = draftsOf(placements);
    const outcomes: Outcome[] = [];
    const waiting: MemoryProposalId[] = [];

    for (const draft of drafts) {
      if (!failed.some((each) => each.repository.equals(draft.repository))) {
        await this.attempted(settled, draft.repository, failed, async () => {
          const { outcome, changed, gone } = await this.wrote(settled, draft);

          for (const id of changed) {
            settled = settled.outdated(id, this.clock.now());
          }
          waiting.push(...gone);
          outcomes.push(...(outcome ? [outcome] : []));
        });
      }
    }

    const emptied: Repository[] = [];
    const left = settled.pullRequests.open.filter(
      (each) =>
        !each.held &&
        !drafts.some(
          (draft) =>
            draft.repository.equals(each.repository) &&
            draft.files.some(({ proposal }) =>
              settled.toWrite.some(
                (one) =>
                  one.id.equals(proposal.id) &&
                  !waiting.some((id) => id.equals(one.id)),
              ),
            ),
        ),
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
      unwritable: [
        ...placements.flatMap((each) =>
          each.kind === 'unwritable' ? [each.proposal.id] : [],
        ),
        // Left out, a waiting one is stalled, so the hourly check looks for its file again. Beside others that would
        // push their pull request anew every hour, so there it waits for the next apply or drafting.
        ...waiting.filter(() =>
          outcomes.some((each) => each.kind === 'opened'),
        ),
      ],
      failed,
      at: this.clock.now(),
    });
  }

  /**
   * Settles the proposals to forget a memory the team changed or removed first. One in a pull request a person pushed
   * to, or that the code host does not answer about, stays as it is.
   */
  private async withoutOutdated(
    set: MemoryProposalSet,
    memorySets: readonly MemorySet[],
    failed: Failed[],
  ): Promise<MemoryProposalSet> {
    let settled = set;

    for (const each of set.toWrite) {
      if (!isOutdated(each, memorySets)) {
        continue;
      }

      const letGo = () => {
        settled = settled.outdated(each.id, this.clock.now());
      };
      const pullRequest = set.pullRequests.current.find((one) =>
        each.inPullRequest(one.url),
      );

      if (!pullRequest) {
        letGo();
      } else if (
        !failed.some((one) => one.repository.equals(pullRequest.repository))
      ) {
        await this.attempted(set, pullRequest.repository, failed, async () => {
          if (!(await this.pushedTo(set, pullRequest))) {
            letGo();
          }
        });
      }
    }

    return settled;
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
        reason: textOfError(error),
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
        unwritable: [],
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

  /**
   * Writes one repository's draft and notes what came of it, and which proposals to forget a memory it left out, since
   * the team merged something no apply brought in yet: a change of its text, or that its file is gone. A gone one waits
   * for that apply, which tells whether the team removed the memory or moved it.
   */
  private async wrote(
    set: MemoryProposalSet,
    draft: RepositoryDraft,
  ): Promise<{
    readonly outcome: Outcome | null;
    readonly changed: readonly MemoryProposalId[];
    readonly gone: readonly MemoryProposalId[];
  }> {
    const outcome = await this.written(set, draft);

    if (outcome.kind !== 'changed') {
      return { outcome, changed: [], gone: [] };
    }

    const { paths, gone } = outcome;
    const files = draft.files.filter((each) => !paths.includes(each.path));
    const leftOut = (isGone: boolean): MemoryProposalId[] =>
      draft.files
        .filter(
          ({ path }) => paths.includes(path) && gone.includes(path) === isGone,
        )
        .map((each) => each.proposal.id);
    const rest =
      files.length === 0
        ? { outcome: null, changed: [], gone: [] }
        : await this.wrote(set, { ...draft, files });

    return {
      outcome: rest.outcome,
      changed: [...leftOut(false), ...rest.changed],
      gone: [...leftOut(true), ...rest.gone],
    };
  }

  private async written(
    set: MemoryProposalSet,
    draft: RepositoryDraft,
  ): Promise<
    Outcome | Extract<DraftedPullRequest, { readonly kind: 'changed' }>
  > {
    const branch = set.pullRequests.branchFor(
      draft.repository,
      memoryBranchOf(set),
    );
    const drafted = await Promise.all(
      draft.files.map(async (each) => ({
        proposal: each.proposal,
        path: each.path,
        source: await this.sourceOf(
          set,
          each.proposal.scope.teamId,
          each.proposal,
        ),
      })),
    );
    const outcome = await this.pullRequests.draft({
      workspaceId: set.workspaceId,
      repository: draft.repository,
      branch,
      title: memoryPullRequestTitle(draft.files),
      body: memoryPullRequestBody(drafted),
      files: draft.files.map(({ path, deletes, proposal, set, name }) =>
        deletes
          ? {
              path,
              content: null,
              holding: set.standing(name)?.file.content ?? '',
            }
          : {
              path,
              content: MemoryFile.render({
                body: proposal.body,
                scope: proposal.scope,
              }),
            },
      ),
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
        folder: each.folder,
      }));
    const written = writtenOf(draft.files);

    switch (outcome.kind) {
      case 'changed':
        return outcome;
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

  // A person's answer is read on its task. The run that proposed it can be in a chat.
  private sourceOf(
    set: MemoryProposalSet,
    teamId: TeamId,
    proposal: RepositoryDraft['files'][number]['proposal'],
  ): Promise<string | null> {
    return proposal.provenance.fromAnswer
      ? this.links.taskPage(set.workspaceId, teamId, set.taskId)
      : this.links.runPage(set.workspaceId, teamId, proposal.provenance.runId);
  }
}
