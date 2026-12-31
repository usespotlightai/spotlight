import type {
  MemoryProposal,
  SendingSet,
  WrittenMemory,
} from '@memory/domain/entities/memory-proposal.entity';
import { MemoryReviewRequested } from '@memory/domain/events/memory-review-requested.event';
import { MemoryReviewResolved } from '@memory/domain/events/memory-review-resolved.event';
import { AnswerAlreadyTaughtError } from '@memory/domain/exceptions/answer-already-taught.error';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryInHeldPullRequestError } from '@memory/domain/exceptions/memory-in-held-pull-request.error';
import { UnknownMemoryError } from '@memory/domain/exceptions/unknown-memory.error';
import {
  type MemoryDraftFailure,
  memoryDraftFailureOf,
} from '@memory/domain/value-objects/memory-draft-failure.vo';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import type { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import {
  type DraftedMemoryPullRequest,
  MemoryPullRequests,
} from '@memory/domain/value-objects/memory-pull-request.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import { firstOf } from '@shared-kernel/domain/item-at';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const runsOf = (proposals: readonly MemoryProposal[]): RunId[] =>
  proposals
    .map((each) => each.provenance.runId)
    .filter(
      (runId, at, all) => all.findIndex((one) => one.equals(runId)) === at,
    );

interface DraftedFiles {
  readonly pullRequest: DraftedMemoryPullRequest;
  readonly written: readonly {
    readonly proposal: MemoryProposalId;
    readonly setId: MemorySetId;
    readonly name: MemoryName;
    readonly folder: string;
  }[];
}

/** What one drafting did, repository by repository. */
export interface MemoryDraftResult {
  /** Each repository's pull request it wrote, and the proposals it holds. */
  readonly opened: readonly DraftedFiles[];
  /** Pull requests it found merged or closed before it wrote, with what it was writing there when its record was lost. */
  readonly found: readonly (DraftedFiles & { readonly merged: boolean })[];
  /** Repositories whose open pull request a person pushed to, which Spotlight leaves as it is. */
  readonly held: readonly DraftedMemoryPullRequest[];
  /** Repositories left with nothing to write. */
  readonly emptied: readonly Repository[];
  /** Accepted proposals no memory set it may write to takes. */
  readonly unwritable: readonly MemoryProposalId[];
  /** Repositories it could not reach, and why: it drafts them again later. */
  readonly failed: readonly {
    readonly repository: Repository;
    readonly reason: string;
  }[];
  readonly at: Date;
}

interface State {
  readonly id: MemoryProposalSetId;
  readonly taskId: TaskId;
  readonly workspaceId: WorkspaceId;
  readonly proposals: readonly MemoryProposal[];
  readonly pullRequests: MemoryPullRequests;
  readonly job: PendingJob | null;
  readonly version: number;
  readonly discarded: boolean;
  readonly failures: readonly MemoryDraftFailure[];
  readonly deleted: boolean;
}

/**
 * What the runs of one task asked the team to remember or forget, and the pull requests that write what a person
 * accepted into the folders the team's memory sets send: one per repository, redrafted whenever a proposal is
 * accepted or one to be written is dismissed.
 */
export class MemoryProposalSet
  extends EventRecorder
  implements HasPendingJob<MemoryProposalSet>
{
  private constructor(private readonly state: State) {
    super();
  }

  static create(input: {
    id: MemoryProposalSetId;
    taskId: TaskId;
    workspaceId: WorkspaceId;
  }): MemoryProposalSet {
    return new MemoryProposalSet({
      ...input,
      proposals: [],
      pullRequests: MemoryPullRequests.none(),
      job: null,
      version: 0,
      discarded: false,
      failures: [],
      deleted: false,
    });
  }

  static rehydrate(input: {
    id: MemoryProposalSetId;
    taskId: TaskId;
    workspaceId: WorkspaceId;
    proposals: readonly MemoryProposal[];
    pullRequests: MemoryPullRequests;
    job: PendingJob | null;
    version: number;
    discarded: boolean;
    failures: readonly MemoryDraftFailure[];
  }): MemoryProposalSet {
    if (
      new Set(input.proposals.map((each) => each.id.value)).size !==
      input.proposals.length
    ) {
      throw new InconsistentStateError(
        'memory proposal set',
        'has the same proposal twice',
      );
    }

    if (
      input.proposals.some(
        (each) => !each.provenance.taskId.equals(input.taskId),
      )
    ) {
      throw new InconsistentStateError(
        'memory proposal set',
        'has a proposal that cites another task',
      );
    }

    if (
      input.proposals.some(
        (each) =>
          each.state === 'opened' &&
          each.written !== null &&
          !input.pullRequests.isCurrent(each.written.pullRequest),
      )
    ) {
      throw new InconsistentStateError(
        'memory proposal set',
        'has a proposal opened in a pull request that is not open',
      );
    }

    if (input.discarded && input.proposals.some((each) => each.pending)) {
      throw new InconsistentStateError(
        'memory proposal set',
        'still waits on a proposal after its task was deleted',
      );
    }

    return new MemoryProposalSet({ ...input, deleted: false });
  }

  get id(): MemoryProposalSetId {
    return this.state.id;
  }

  get taskId(): TaskId {
    return this.state.taskId;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get proposals(): readonly MemoryProposal[] {
    return this.state.proposals;
  }

  get pullRequests(): MemoryPullRequests {
    return this.state.pullRequests;
  }

  get job(): PendingJob | null {
    return this.state.job;
  }

  get version(): number {
    return this.state.version;
  }

  get isDeleted(): boolean {
    return this.state.deleted;
  }

  /** Its task was deleted: it only closes the pull requests it still has open, then goes. */
  get isDiscarded(): boolean {
    return this.state.discarded;
  }

  /** The repositories the last drafting could not write to. */
  get failures(): readonly MemoryDraftFailure[] {
    return this.state.failures;
  }

  /**
   * Has work its drafting gave up on: a repository it could not write to, a pull request still to close, an accepted
   * proposal not written yet that a memory set takes, or a deleted task's set still to go.
   */
  get stalled(): boolean {
    return (
      this.state.job === null &&
      (this.state.failures.length > 0 ||
        this.pullRequests.closing.length > 0 ||
        this.proposals.some((each) => each.unwritten) ||
        this.isDiscarded)
    );
  }

  /** Drafts again what its drafting gave up on. */
  revive(): MemoryProposalSet {
    return this.stalled ? this.redrafting() : this;
  }

  /**
   * Notes that a person pushed to the open pull request at this address, as Spotlight found before a drafting did,
   * so a reject of what it holds is refused.
   */
  pullRequestHeld(url: PullRequestUrl): MemoryProposalSet {
    return this.with({ pullRequests: this.pullRequests.heldBy(url) });
  }

  /** What a drafting writes: accepted proposals, not written yet or in a pull request still open. */
  get toWrite(): readonly MemoryProposal[] {
    return this.state.proposals.filter((each) => each.toWrite);
  }

  remember(proposal: MemoryProposal): MemoryProposalSet {
    this.assertTakesIn([proposal]);

    if (this.twinOf(proposal)) {
      return this;
    }

    return this.awaitingReviewOf([proposal], proposal.provenance.runId);
  }

  /**
   * Takes in what a run learned from one answer of a person: a memory, one to forget, or both where the first replaces
   * the second. An answer teaches once, so nobody has to decide on it again. A pattern of corrections can still cite it.
   */
  learn(lesson: readonly MemoryProposal[]): MemoryProposalSet {
    this.assertTakesIn(lesson);

    const notes = [...new Set(lesson.flatMap((each) => each.provenance.notes))];
    const note = firstOf(notes);
    const runId = firstOf(lesson)?.provenance.runId;

    if (
      note === undefined ||
      runId === undefined ||
      notes.length > 1 ||
      lesson.some((each) => !each.provenance.fromAnswer)
    ) {
      throw InvalidMemoryError.ofSet('learns from one answer at a time');
    }

    const earlier = this.taughtBy(note);

    if (earlier.length === 0) {
      return this.awaitingReviewOf(lesson, runId);
    }

    if (
      earlier.length === lesson.length &&
      lesson.every((each) =>
        earlier.some((one) => one.undecidedIn(runId) && one.matches(each)),
      )
    ) {
      return this;
    }

    throw new AnswerAlreadyTaughtError();
  }

  /** What was proposed from that note of the task, also what a person decided on since. */
  taughtBy(note: number): readonly MemoryProposal[] {
    return this.proposals.filter((each) =>
      each.provenance.notes.includes(note),
    );
  }

  /** The memory that the team forgets when it takes in this one, both learned from the same answer. */
  replacedWith(proposal: MemoryProposal): MemoryKey | null {
    return proposal.forgets || !proposal.provenance.fromAnswer
      ? null
      : (this.proposals.find(
          (each) => each.forgets && each.provenance.equals(proposal.provenance),
        )?.forgets?.key ?? null);
  }

  findProposal(proposal: MemoryProposal): MemoryProposal | null {
    return (
      this.proposals.find((each) => each.id.equals(proposal.id)) ??
      this.twinOf(proposal)
    );
  }

  /** A person still has to accept or dismiss a proposal of this run. */
  awaitsReviewIn(runId: RunId): boolean {
    return this.proposals.some((each) => each.undecidedIn(runId));
  }

  stepsRemembered(runId: RunId): readonly number[] {
    return this.proposals
      .filter((each) => each.provenance.runId.equals(runId))
      .flatMap((each) => each.provenance.steps);
  }

  /** Accepts a proposal, so a drafting writes it into its repository's pull request. */
  accept(input: {
    runId: RunId;
    id: MemoryProposalId;
    by: UserId;
    at: Date;
  }): MemoryProposalSet {
    const found = this.proposalNamed(input.id, input.runId);

    return this.decided([found.accepted(input.by, input.at)]).redrafting();
  }

  /**
   * Rejects a proposal: it closes. One a person accepted is redrafted out of its pull requests, even when it never
   * opened, since a drafting running now may be writing it. One in a pull request a person pushed to stays: Spotlight
   * cannot take it out.
   */
  reject(input: {
    runId: RunId;
    id: MemoryProposalId;
    by: UserId;
    at: Date;
  }): MemoryProposalSet {
    const found = this.proposalNamed(input.id, input.runId);
    const written = found.state === 'opened' ? found.written : null;
    const held = written && this.pullRequests.heldAt(written.pullRequest);

    if (held) {
      throw new MemoryInHeldPullRequestError(held.url.value);
    }

    const rejected = this.decided([found.closed(input.at, input.by)]);

    return found.toWrite ? rejected.redrafting() : rejected;
  }

  /**
   * Closes an accepted proposal to forget a memory the team changed or removed first, taking it out of its pull
   * request before: nobody decided to forget the new text, and one that is gone needs no pull request.
   */
  outdated(id: MemoryProposalId, at: Date): MemoryProposalSet {
    return this.with({
      proposals: this.proposals.map((each) => {
        if (!each.id.equals(id)) {
          return each;
        }

        const accepted = each.state === 'opened' ? each.withdrawn() : each;

        return accepted.closed(at, null);
      }),
    });
  }

  /**
   * Takes in what a drafting did. A proposal it wrote opens in its repository's pull request; one a redrafted pull
   * request no longer holds, since its memory set stopped taking memories, goes back to wait, so neither a merge nor
   * a close settles it. A repository left with nothing gets its pull request marked closing, closed by the next
   * drafting; what it holds stays opened in it until then, so a person who pushed to it keeps it. A pull request found
   * settled before its record was lost settles what was being written there. A repository it could not reach is drafted
   * again later, while what it wrote elsewhere stands.
   */
  drafted(result: MemoryDraftResult): MemoryProposalSet {
    const openedIn = (each: DraftedFiles): MemoryProposal[] =>
      each.written.map((written) => {
        const proposal = this.proposals.find((one) =>
          one.id.equals(written.proposal),
        );

        if (!proposal?.toWrite) {
          throw new InconsistentStateError(
            'memory proposal set',
            'drafted a proposal that is not accepted',
          );
        }

        const at: WrittenMemory = {
          setId: written.setId,
          name: written.name,
          folder: written.folder,
          repository: each.pullRequest.repository,
          pullRequest: each.pullRequest.url,
        };

        return proposal.opened(at);
      });
    const opened = [...result.opened, ...result.found].flatMap(openedIn);
    const redrafted = result.opened.flatMap(
      (each) => this.pullRequests.in(each.pullRequest.repository) ?? [],
    );
    const withdrawn = this.proposals
      .filter(
        (each) =>
          each.state === 'opened' &&
          redrafted.some((one) => each.inPullRequest(one.url)) &&
          !opened.some((one) => one.id.equals(each.id)),
      )
      .map((each) => each.withdrawn());
    const written = [
      ...result.opened.map((each) => ({
        pullRequest: each.pullRequest,
        held: false,
      })),
      ...result.found.map((each) => ({
        pullRequest: each.pullRequest,
        held: false,
      })),
      ...result.held.map((pullRequest) => ({ pullRequest, held: true })),
    ].reduce(
      (all, each) => all.drafted(each.pullRequest, each.held),
      this.pullRequests,
    );
    const pullRequests = result.emptied.reduce(
      (all, repository) => all.emptied(repository),
      written,
    );
    const changed = [...opened, ...withdrawn];
    const found = result.found.reduce<MemoryProposalSet>(
      (set, each) =>
        set.pullRequestSettled({
          url: each.pullRequest.url,
          merged: each.merged,
          at: result.at,
        }),
      this.with({
        proposals: this.proposals.map(
          (each) => changed.find((one) => one.id.equals(each.id)) ?? each,
        ),
        pullRequests,
      }),
    );
    const retry = (this.state.job ?? PendingJob.fresh()).scheduleRetry(
      result.at,
    );

    const placed = found.with({
      proposals: found.proposals.map((each) =>
        each.state === 'accepted'
          ? each.unwritableAs(
              result.unwritable.some((one) => one.equals(each.id)),
            )
          : each,
      ),
    });

    return placed.with({
      failures: result.failed.map((each) =>
        memoryDraftFailureOf({ ...each, at: result.at }),
      ),
      job:
        result.failed.length > 0
          ? retry.exhausted
            ? null
            : retry
          : pullRequests.closing.length > 0 ||
              (result.found.length > 0 &&
                placed.proposals.some((each) => each.unwritten))
            ? PendingJob.fresh()
            : null,
    });
  }

  /**
   * What a drafting of a deleted task leaves to do when it ended after its set went: only its open pull requests, which
   * the next drafting closes before it goes for good.
   */
  leftToClose(): MemoryProposalSet {
    return MemoryProposalSet.create(this.state).with({
      pullRequests: this.pullRequests.open.reduce(
        (all, each) => all.emptied(each.repository),
        this.pullRequests,
      ),
      discarded: true,
      job: PendingJob.fresh(),
    });
  }

  /**
   * A drafting ended after this set changed, so what it did is not stored. Takes in the pull requests it opened and
   * what it wrote into them, for the next drafting to settle, write or close.
   *
   * It may also have written over what a drafting that began meanwhile wrote, so another follows. When one is still to
   * begin, or runs now under a lease of its own, that one sees to it at its end: it finds this set changed too. So only
   * the drafting that holds the newest lease asks for another, and slow ones cannot overtake each other without end.
   */
  overtakenBy(
    late: MemoryProposalSet,
    lease: PendingJob | null,
    now: Date,
  ): MemoryProposalSet {
    const pullRequests = late.pullRequests.open
      .filter(
        (each) =>
          !this.pullRequests.holds(each.url) &&
          this.pullRequests.in(each.repository) === null,
      )
      .reduce((all, each) => {
        const known = all.drafted(each, each.held);

        return this.isDiscarded ? known.emptied(each.repository) : known;
      }, this.pullRequests);
    const { job } = this.state;
    const isNewest =
      job === null ||
      (lease !== null &&
        job.nextAttemptAt?.getTime() === lease.nextAttemptAt?.getTime());
    const wroteOf = (proposal: MemoryProposal): WrittenMemory | null => {
      const wrote = late.proposals.find((each) => each.id.equals(proposal.id));

      return wrote?.state === 'opened' &&
        wrote.written !== null &&
        pullRequests.isCurrent(wrote.written.pullRequest)
        ? wrote.written
        : null;
    };

    return this.with({
      proposals: this.proposals.map((each) => {
        const wrote = each.state === 'accepted' ? wroteOf(each) : null;

        return wrote ? each.opened(wrote) : each;
      }),
      pullRequests,
      job: isNewest ? PendingJob.fresh().scheduleRetry(now) : job,
    });
  }

  /**
   * Settles what a pull request held once it merged or closed on the code host. What one marked closing held goes
   * back to wait when it closes, since Spotlight closed it for having nothing left to write.
   *
   * What still waits is drafted again. One the last drafting could not write, as when its file was gone, is only once
   * no other pull request is open: that drafting would push to it anew.
   */
  pullRequestSettled(input: {
    url: PullRequestUrl;
    merged: boolean;
    at: Date;
  }): MemoryProposalSet {
    if (!this.pullRequests.holds(input.url)) {
      return this;
    }

    const closing = this.pullRequests.closing.some((each) =>
      each.url.equals(input.url),
    );
    const held = this.proposals.filter(
      (each) => each.state === 'opened' && each.inPullRequest(input.url),
    );
    const withdrawn =
      !input.merged && closing ? held.map((each) => each.withdrawn()) : [];
    const settled =
      !input.merged && closing
        ? []
        : held.map((each) =>
            input.merged ? each.merged(input.at) : each.closed(input.at, null),
          );

    const next = this.with({
      pullRequests: this.pullRequests.settled(input.url, input.merged),
      proposals: this.proposals.map(
        (each) => withdrawn.find((one) => one.id.equals(each.id)) ?? each,
      ),
    }).decided(settled);

    const wasLast =
      this.pullRequests.isCurrent(input.url) &&
      next.pullRequests.current.length === 0;

    return next.proposals.some(
      (each) => each.unwritten || (wasLast && each.waitsForFolder),
    )
      ? next.redrafting()
      : next;
  }

  /**
   * A memory set of this team was applied: what waited for a writable folder there is drafted again, and so is what
   * a drafting in flight may have placed against the folders as they were.
   */
  foldersChangedIn(teamId: TeamId): MemoryProposalSet {
    const ofTeam = this.proposals.filter((each) =>
      each.scope.teamId.equals(teamId),
    );
    const waiting = ofTeam.filter((each) => each.waitsForFolder);
    const inFlight =
      this.state.job !== null && ofTeam.some((each) => each.unwritten);

    if (waiting.length === 0 && !inFlight) {
      return this;
    }

    return this.with({
      proposals: this.proposals.map((each) =>
        waiting.includes(each) ? each.unwritableAs(false) : each,
      ),
    }).redrafting();
  }

  /**
   * Settles the proposals an apply brought in: names written into its folder that now stand, or forgotten ones that
   * went. One already merged stops keeping its name, which the memory set now holds.
   */
  applied(input: {
    set: SendingSet;
    stood: readonly MemoryName[];
    gone: readonly MemoryName[];
    at: Date;
  }): MemoryProposalSet {
    const settled = this.proposals
      .filter(
        (each) =>
          each.awaitsApply &&
          each.writtenIn(input.set) &&
          (each.forgets ? input.gone : input.stood).some((name) =>
            each.written?.name.equals(name),
          ),
      )
      .map((each) => each.applied(input.at));

    return settled.length === 0 ? this : this.decided(settled);
  }

  /**
   * Its task was deleted: what still waits closes, and its open pull requests are marked closing. The next drafting
   * closes them, and any a drafting running now opened, before the set goes.
   */
  discard(at: Date): MemoryProposalSet {
    const pullRequests = this.pullRequests.open.reduce(
      (all, each) => all.emptied(each.repository),
      this.pullRequests,
    );

    return this.with({
      proposals: this.proposals.map((each) =>
        each.pending ? each.closed(at, null) : each,
      ),
      pullRequests,
      discarded: true,
      job: PendingJob.fresh(),
    });
  }

  /** Goes, once its task was deleted and it has no pull request left open. */
  closedOut(): MemoryProposalSet {
    if (!this.isDiscarded || this.pullRequests.current.length > 0) {
      throw new InconsistentStateError(
        'memory proposal set',
        'can go only once its task was deleted and its pull requests are closed',
      );
    }

    return this.with({ deleted: true, job: null });
  }

  get hasPendingJob(): boolean {
    return this.state.job !== null;
  }

  get jobExhausted(): boolean {
    return this.state.job?.exhausted ?? false;
  }

  isDue(now: Date): boolean {
    return this.state.job?.isDue(now) ?? false;
  }

  leaseJob(now: Date): MemoryProposalSet {
    const { job } = this.state;

    if (!job?.isDue(now) || job.exhausted) {
      throw new InconsistentStateError(
        'memory proposal set',
        'leased a drafting that was not due',
      );
    }

    return this.with({ job: job.lease(now) });
  }

  scheduleRetry(now: Date): MemoryProposalSet {
    const { job } = this.state;

    return job ? this.with({ job: job.scheduleRetry(now) }) : this;
  }

  waitJob(now: Date): MemoryProposalSet {
    const { job } = this.state;

    return job ? this.with({ job: job.wait(now) }) : this;
  }

  deadLetter(_now: Date): MemoryProposalSet {
    return this.with({ job: null });
  }

  private redrafting(): MemoryProposalSet {
    return this.with({ job: PendingJob.fresh() });
  }

  private assertTakesIn(proposals: readonly MemoryProposal[]): void {
    if (this.isDiscarded) {
      throw InvalidMemoryError.ofSet(
        'takes in nothing once its task is deleted',
      );
    }

    if (proposals.some(({ state }) => state !== 'proposed')) {
      throw InvalidMemoryError.ofSet('takes in only what a run just proposed');
    }

    if (
      proposals.some(({ provenance }) => !provenance.taskId.equals(this.taskId))
    ) {
      throw InvalidMemoryError.ofSet(
        'takes in only a proposal that cites its own task',
      );
    }
  }

  private awaitingReviewOf(
    added: readonly MemoryProposal[],
    runId: RunId,
  ): MemoryProposalSet {
    const next = this.with({ proposals: [...this.proposals, ...added] });

    next.record(new MemoryReviewRequested(this.id, this.taskId, runId));

    return next;
  }

  private twinOf(proposal: MemoryProposal): MemoryProposal | null {
    return (
      this.proposals.find(
        (each) =>
          each.pendingIn(proposal.provenance.runId) && each.matches(proposal),
      ) ?? null
    );
  }

  private proposalNamed(id: MemoryProposalId, runId: RunId): MemoryProposal {
    const found = this.proposals.find(
      (each) => each.id.equals(id) && each.provenance.runId.equals(runId),
    );

    if (!found) {
      throw new UnknownMemoryError(id.value);
    }

    return found;
  }

  /** Takes in proposals that moved, and resolves the review of each run that no longer has one still proposed. */
  private decided(moved: readonly MemoryProposal[]): MemoryProposalSet {
    const next = this.with({
      proposals: this.proposals.map(
        (each) => moved.find((one) => one.id.equals(each.id)) ?? each,
      ),
    });

    for (const runId of runsOf(moved)) {
      if (this.awaitsReviewIn(runId) && !next.awaitsReviewIn(runId)) {
        next.record(new MemoryReviewResolved(this.id, this.taskId, runId));
      }
    }

    return next;
  }

  private with(change: Partial<State>): MemoryProposalSet {
    const next = new MemoryProposalSet({ ...this.state, ...change });

    next.inheritEvents(this);

    return next;
  }
}
