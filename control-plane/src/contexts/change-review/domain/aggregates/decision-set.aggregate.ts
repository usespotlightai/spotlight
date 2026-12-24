import { DecisionDispute } from '@change-review/domain/entities/decision-dispute.entity';
import type { Decision } from '@change-review/domain/entities/decision.entity';
import { DecisionDisputed } from '@change-review/domain/events/decision-disputed.event';
import { DecisionsRecorded } from '@change-review/domain/events/decisions-recorded.event';
import { DecisionsRestored } from '@change-review/domain/events/decisions-restored.event';
import { DecisionsRefusedError } from '@change-review/domain/exceptions/decisions-refused.error';
import { InvalidDecisionError } from '@change-review/domain/exceptions/invalid-decision.error';
import { UnknownDecisionError } from '@change-review/domain/exceptions/unknown-decision.error';
import { DECISION_LIMITS } from '@change-review/domain/services/decision-policy';
import type { DecisionDisputeId } from '@change-review/domain/value-objects/decision-dispute-id.vo';
import type { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import type { DecisionMerge } from '@change-review/domain/value-objects/decision-merge.vo';
import type { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import { DecisionStatus } from '@change-review/domain/value-objects/decision-status.vo';
import type { FilePath } from '@change-review/domain/value-objects/file-path.vo';
import { FollowedPullRequest } from '@change-review/domain/value-objects/followed-pull-request.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class DecisionSet extends EventRecorder {
  private constructor(
    readonly id: DecisionSetId,
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    /** Every decision its runs recorded, also those withdrawn with a pull request that closed unmerged. */
    readonly recorded: readonly Decision[],
    readonly status: DecisionStatus,
    readonly pullRequests: readonly FollowedPullRequest[],
    readonly version: number,
  ) {
    super();
  }

  static open(input: {
    id: DecisionSetId;
    taskId: TaskId;
    workspaceId: WorkspaceId;
  }): DecisionSet {
    return new DecisionSet(
      input.id,
      input.taskId,
      input.workspaceId,
      [],
      DecisionStatus.proposed(),
      [],
      0,
    );
  }

  static rehydrate(input: {
    id: DecisionSetId;
    taskId: TaskId;
    workspaceId: WorkspaceId;
    recorded: readonly Decision[];
    status: DecisionStatus;
    pullRequests: readonly FollowedPullRequest[];
    version: number;
  }): DecisionSet {
    if (
      new Set(input.recorded.map((each) => each.id.value)).size !==
      input.recorded.length
    ) {
      throw new InconsistentStateError(
        'decision set',
        'has the same decision twice',
      );
    }

    if (
      input.pullRequests.some((each, index) =>
        input.pullRequests
          .slice(0, index)
          .some((earlier) => earlier.url.equals(each.url)),
      )
    ) {
      throw new InconsistentStateError(
        'decision set',
        'follows the same pull request twice',
      );
    }

    return new DecisionSet(
      input.id,
      input.taskId,
      input.workspaceId,
      input.recorded,
      input.status,
      input.pullRequests,
      input.version,
    );
  }

  get decisions(): readonly Decision[] {
    return this.recorded.filter((each) => !each.withdrawn);
  }

  /**
   * Records decisions the agent of a run made itself. They join the decisions of earlier runs of the task, each kept
   * with the run that recorded it, and a decision the task holds already is kept once, as recorded now. One that was
   * withdrawn is back. Withdrawn ones count for the limit: nothing merged yet, so each can still come back.
   */
  recordFromRun(runId: RunId, decisions: readonly Decision[]): DecisionSet {
    if (decisions.length === 0 || decisions.length > DECISION_LIMITS.atOnce) {
      throw InvalidDecisionError.ofSet(
        `must list between 1 and ${DECISION_LIMITS.atOnce} decisions`,
      );
    }

    if (decisions.some((each) => !each.recordedIn.equals(runId))) {
      throw InvalidDecisionError.ofSet(
        'takes in only decisions of the run that records them',
      );
    }

    if (this.status.isMerged) {
      throw new DecisionsRefusedError('task-merged');
    }

    const added = decisions.filter(
      (each, at, all) =>
        !this.recorded.some((one) => one.sameAs(each)) &&
        all.findIndex((one) => one.sameAs(each)) === at,
    );
    const known = this.recorded.map((each) => {
      const again = decisions.find((one) => one.sameAs(each));

      return again ? each.recordedAgain(again) : each;
    });

    if (
      added.length === 0 &&
      known.every((each, at) => each === this.recorded[at])
    ) {
      return this;
    }

    if (
      added.length > 0 &&
      known.length + added.length > DECISION_LIMITS.perTask
    ) {
      throw new DecisionsRefusedError('task-full');
    }

    const next = this.with({ recorded: [...known, ...added] });
    const more = next.decisions.length - this.decisions.length;

    if (more > 0) {
      next.record(new DecisionsRecorded(this.id, this.taskId, runId, more));
    }

    return next;
  }

  dispute(input: {
    id: DecisionDisputeId;
    decisionId: DecisionId;
    path: FilePath;
    by: UserId;
    reason: string;
    now: Date;
  }): DecisionSet {
    const target = this.decisions.find((each) =>
      each.id.equals(input.decisionId),
    );

    if (!target) {
      throw new UnknownDecisionError();
    }

    const disputed = target.dispute(
      DecisionDispute.of({
        id: input.id,
        path: input.path,
        by: input.by,
        reason: input.reason,
        at: input.now,
      }),
    );
    const changed = this.with({
      recorded: this.recorded.map((each) =>
        each.equals(target) ? disputed : each,
      ),
    });
    changed.record(
      new DecisionDisputed(this.id, this.taskId, target.id, input.path),
    );
    return changed;
  }

  // Nothing merges when nothing was recorded by then, however late the merge is heard: what a run records after it is for the next pull request.
  merge(pullRequest: PullRequestUrl, merge: DecisionMerge): DecisionSet {
    const known = this.followed(pullRequest);

    if (known.merged) {
      return this;
    }

    const merged = known.mergedAt(merge.at);

    return this.recorded.every((each) => each.isNewerThan(merge.at))
      ? this.following(merged)
      : this.restoredBy(merged).with({ status: this.status.merged(merge) });
  }

  mergedIn(repository: Repository): readonly Decision[] {
    return this.status.mergeIn(repository)
      ? this.decisions.filter((each) => each.isWithin(repository))
      : [];
  }

  // The task can know of a close, a reopening or another pull request before these decisions hear of it, or after.
  closedUnmerged(
    closed: PullRequestUrl,
    close: { readonly at: Date; readonly stateAt: Date },
    task: {
      readonly pullRequests: readonly PullRequestUrl[];
      readonly openPullRequests: readonly PullRequestUrl[];
    },
  ): DecisionSet {
    const known = this.followed(closed);
    const closing = known.closed(close.at, close.stateAt);

    if (closing === known) {
      return this;
    }

    const next = this.following(closing);
    const standing = [
      ...task.openPullRequests.filter((each) => !next.follows(each)),
      ...next.standing,
    ];
    const followed = next.pullRequests.map((each) => each.url);
    const had = [
      ...followed,
      ...task.pullRequests.filter((each) => !next.follows(each)),
    ];

    return next.with({
      recorded: next.recorded.map((each) =>
        each.withdrawn || !next.leaves(each, closed, standing)
          ? each
          : each.withdraw(
              had.filter(
                (one) => !each.isNewerThan(next.followed(one).closedAt),
              ),
            ),
      ),
    });
  }

  reopened(pullRequest: PullRequestUrl, stateAt: Date): DecisionSet {
    const known = this.followed(pullRequest);
    const next = known.reopened(stateAt);

    return next === known ? this : this.restoredBy(next);
  }

  // A decision goes with the last pull request it is about, and every one goes with the last of the task. One recorded after that closed is for the next.
  private leaves(
    decision: Decision,
    closed: PullRequestUrl,
    standing: readonly PullRequestUrl[],
  ): boolean {
    const carriedBy = (url: PullRequestUrl): boolean =>
      !decision.isNewerThan(this.followed(url).closedAt);
    const goesWith = (urls: readonly PullRequestUrl[]): boolean =>
      urls.some(carriedBy);
    const carrying = standing.filter(carriedBy);

    if (
      !this.status.isMerged &&
      carrying.length === 0 &&
      goesWith(this.pullRequests.map((each) => each.url))
    ) {
      return true;
    }

    return (
      decision.isAbout(closed) &&
      !carrying.some((each) => decision.isAbout(each)) &&
      goesWith(
        this.pullRequests.flatMap((each) =>
          decision.isAbout(each.url) ? [each.url] : [],
        ),
      ) &&
      !this.someRepositoryMerged(decision)
    );
  }

  private someRepositoryMerged(decision: Decision): boolean {
    return this.status.merges.some((each) =>
      decision.isWithin(each.repository),
    );
  }

  // Only the pull requests that the task had when a decision was withdrawn bring it back, not one opened later. A repository has one merge, so a decision left out of it stays out.
  private restoredBy(pullRequest: FollowedPullRequest): DecisionSet {
    const next = this.following(pullRequest);
    const recorded = next.recorded.map((each) => {
      const about = each.withdrawnWith.filter((one) => each.isAbout(one));
      const by = about.length > 0 ? about : each.withdrawnWith;

      return by.some((one) => next.standing.some((it) => it.equals(one))) &&
        !this.someRepositoryMerged(each)
        ? each.restore()
        : each;
    });
    const restored = recorded.filter(
      (each, at) => each !== next.recorded[at],
    ).length;

    if (restored === 0) {
      return next;
    }

    const back = next.with({ recorded });

    back.record(new DecisionsRestored(this.id, this.taskId, restored));

    return back;
  }

  private get standing(): readonly PullRequestUrl[] {
    return this.pullRequests.flatMap((each) =>
      each.open || each.merged ? [each.url] : [],
    );
  }

  private follows(url: PullRequestUrl): boolean {
    return this.pullRequests.some((each) => each.url.equals(url));
  }

  private followed(url: PullRequestUrl): FollowedPullRequest {
    return (
      this.pullRequests.find((each) => each.url.equals(url)) ??
      FollowedPullRequest.of(url)
    );
  }

  private following(pullRequest: FollowedPullRequest): DecisionSet {
    return this.with({
      pullRequests: [
        ...this.pullRequests.filter(
          (each) => !each.url.equals(pullRequest.url),
        ),
        pullRequest,
      ],
    });
  }

  private with(change: {
    recorded?: readonly Decision[];
    status?: DecisionStatus;
    pullRequests?: readonly FollowedPullRequest[];
  }): DecisionSet {
    const next = new DecisionSet(
      this.id,
      this.taskId,
      this.workspaceId,
      change.recorded ?? this.recorded,
      change.status ?? this.status,
      change.pullRequests ?? this.pullRequests,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
