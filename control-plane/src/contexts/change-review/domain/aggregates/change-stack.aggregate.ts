import type { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import { ChangeStackBecameReady } from '@change-review/domain/events/change-stack-became-ready.event';
import { ChangeStackCompleted } from '@change-review/domain/events/change-stack-completed.event';
import { ChangeStackHeld } from '@change-review/domain/events/change-stack-held.event';
import { ChangeStackRedrafted } from '@change-review/domain/events/change-stack-redrafted.event';
import { ChangeStackRedraftingEnded } from '@change-review/domain/events/change-stack-redrafting-ended.event';
import { TrialStackSettled } from '@change-review/domain/events/trial-stack-settled.event';
import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { NoStackOwnerError } from '@change-review/domain/exceptions/no-stack-owner.error';
import { NoStackWithoutCheckoutsError } from '@change-review/domain/exceptions/no-stack-without-checkouts.error';
import { UnknownQuestionError } from '@change-review/domain/exceptions/unknown-question.error';
import {
  CHANGE_STACK_REDRAFT_LIFECYCLE,
  type ChangeStackRedraftEvent,
  type ChangeStackRedraftState,
} from '@change-review/domain/lifecycles/change-stack-redraft.lifecycle';
import {
  CHANGE_STACK_LIFECYCLE,
  type ChangeStackState,
} from '@change-review/domain/lifecycles/change-stack.lifecycle';
import { arranged } from '@change-review/domain/services/arrange-stack';
import { checkStepsOf } from '@change-review/domain/services/check-steps';
import { placedHunks } from '@change-review/domain/services/diff-facts';
import { DraftedStack } from '@change-review/domain/services/drafted-stack';
import { generatedEntries } from '@change-review/domain/services/generated-entries';
import { PreviousStack } from '@change-review/domain/services/previous-stack';
import {
  type RedraftRequest,
  redraftRequestOf,
} from '@change-review/domain/services/redraft-request';
import { changeLayerCount } from '@change-review/domain/services/stack-checks';
import { assertOneOwner } from '@change-review/domain/services/stack-owner';
import { StackProposal } from '@change-review/domain/services/stack-proposal';
import { actsOutsideSpotlight } from '@change-review/domain/services/trial-isolation';
import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import type { Diff } from '@change-review/domain/value-objects/diff.vo';
import { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import type { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type {
  CheckEntry,
  CheckStep,
} from '@change-review/domain/value-objects/stack-check.vo';
import type {
  DraftedCohort,
  LayerQuestion,
  ProposedCohort,
  RemovedLayer,
  StackCohort,
} from '@change-review/domain/value-objects/stack-cohort.vo';
import type { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import type {
  LayerId,
  QuestionId,
} from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import type { StackProblem } from '@change-review/domain/value-objects/stack-problem.vo';
import {
  type ProducedStackFailure,
  type StackFailure,
  StackProgress,
} from '@change-review/domain/value-objects/stack-progress.vo';
import {
  type StackVisibility,
  visibilityOf,
} from '@change-review/domain/value-objects/stack-visibility.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import {
  type ModelCall,
  ModelUsage,
} from '@shared-kernel/domain/value-objects/model-usage.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface CitedHunk {
  readonly path: string;
  readonly patch: string;
}

const baseOf = (raw: string): CommitSha => {
  const sha = CommitSha.parsed(raw);

  if (!sha) {
    throw InvalidChangeStackError.because(
      'base must be a full 40-character commit hash',
    );
  }

  return sha;
};

const assignedHunks = (cohorts: readonly StackCohort[]): string[] =>
  cohorts.flatMap((cohort) =>
    cohort.layers.flatMap((layer) => layer.hunks.map((entry) => entry.hunk)),
  );

const assertRevisedOnlyWithPrevious = (stack: {
  readonly previous: ChangeStackId | null;
  readonly cohorts: readonly StackCohort[];
  readonly removed: readonly RemovedLayer[];
}): void => {
  const revised =
    stack.removed.length > 0 ||
    stack.cohorts.some((cohort) =>
      cohort.layers.some((layer) => layer.revision !== null),
    );

  if (revised && !stack.previous) {
    throw new InconsistentStateError(
      'change stack',
      'is revised, yet follows no previous stack',
    );
  }
};

const PUSHED_OUTSIDE_TASK = 'comes from a push, yet belongs to no task';

const assertHeldOnlyUndrafted = (stack: {
  readonly held: boolean;
  readonly progress: StackProgress;
  readonly redrafting: boolean;
}): void => {
  if (
    stack.held &&
    (stack.progress.state !== 'generating' || stack.redrafting)
  ) {
    throw new InconsistentStateError(
      'change stack',
      'is held back from drafting, yet is already drafted',
    );
  }
};

const pushedOutsideTask = (
  origin: StackOrigin,
  owner: { readonly taskId: TaskId | null },
): boolean => origin.kind === 'push' && !owner.taskId;

const assertComplete = (
  progress: StackProgress,
  diff: Diff,
  cohorts: readonly StackCohort[],
): void => {
  const wrong = (problem: string): never => {
    throw new InconsistentStateError('change stack', problem);
  };

  if (progress.state === 'generating' && cohorts.length > 0) {
    wrong('is still generating, yet already has cohorts');
  }

  if (progress.state !== 'ready') {
    return;
  }

  if (cohorts.length === 0) {
    wrong('is ready, yet assigns nothing');
  }

  const assigned = assignedHunks(cohorts);
  const counted = new Map<string, number>();

  for (const hunk of assigned) {
    counted.set(hunk, (counted.get(hunk) ?? 0) + 1);
  }

  for (const [hunk, times] of counted) {
    if (times > 1) {
      wrong(`assigns ${hunk} ${times} times`);
    }
  }

  for (const hunk of diff.hunks) {
    if (!counted.has(hunk.id)) {
      wrong(`leaves ${hunk.id} out`);
    }
  }

  for (const hunk of counted.keys()) {
    if (!diff.hunks.some((each) => each.id === hunk)) {
      wrong(`assigns ${hunk}, which the diff does not contain`);
    }
  }
};

interface Drafting {
  readonly previous?: ChangeStack | null;
}

export class ChangeStack
  extends EventRecorder
  implements HasPendingJob<ChangeStack>
{
  private constructor(
    readonly id: ChangeStackId,
    readonly origin: StackOrigin,
    readonly taskId: TaskId | null,
    readonly teamId: TeamId | null,
    readonly trial: boolean,
    readonly workspaceId: WorkspaceId,
    readonly owner: string,
    readonly repository: RepositoryName | null,
    readonly base: CommitSha | null,
    readonly diff: Diff,
    readonly facts: StackFacts,
    readonly cohorts: readonly StackCohort[],
    readonly progress: StackProgress,
    readonly job: PendingJob,
    readonly request: CheckRequest | null,
    readonly redrafting: boolean,
    readonly usage: ModelUsage,
    readonly previous: ChangeStackId | null,
    readonly removed: readonly RemovedLayer[],
    readonly problems: readonly StackProblem[],
    /** Waits to be drafted until a person is about to look at it, so a change superseded before then costs no session. */
    readonly held: boolean,
    readonly version: number,
  ) {
    super();
  }

  static startGeneration(input: {
    id: ChangeStackId;
    origin: StackOrigin;
    taskId: TaskId | null;
    teamOfRun: TeamId | null;
    trial: boolean;
    checkouts: number;
    workspaceId: WorkspaceId;
    owner: string;
    repository: string | null;
    base: string | null;
    diff: Diff;
    facts: StackFacts;
    request: CheckRequest | null;
    taskStacks?: readonly ChangeStack[];
    now: Date;
  }): ChangeStack {
    if (input.checkouts === 0) {
      throw new NoStackWithoutCheckoutsError();
    }

    const owner = {
      taskId: input.taskId,
      teamId: input.taskId ? null : input.teamOfRun,
      trial: input.trial,
    };
    if (!owner.taskId && !owner.teamId) {
      throw new NoStackOwnerError();
    }
    assertOneOwner('change stack', owner);
    if (pushedOutsideTask(input.origin, owner)) {
      throw InvalidChangeStackError.because(PUSHED_OUTSIDE_TASK);
    }

    const repository =
      input.repository !== null && input.repository.trim() !== ''
        ? RepositoryName.of(input.repository)
        : null;
    const previous = PreviousStack.chosenFrom(input.taskStacks ?? [], {
      id: input.id,
      taskId: owner.taskId,
      repository,
    });
    const held =
      owner.taskId !== null &&
      !owner.trial &&
      placedHunks(input.facts).length > 0;

    const started = new ChangeStack(
      input.id,
      input.origin,
      owner.taskId,
      owner.teamId,
      input.trial,
      input.workspaceId,
      input.owner,
      repository,
      input.base !== null && input.base.trim() !== ''
        ? baseOf(input.base)
        : null,
      input.diff,
      input.facts,
      [],
      StackProgress.generating(input.now),
      PendingJob.fresh(),
      input.request,
      false,
      ModelUsage.none(),
      previous?.id ?? null,
      [],
      [],
      held,
      0,
    );

    if (owner.taskId && held) {
      started.record(new ChangeStackHeld(input.id, owner.taskId));
    }

    return started;
  }

  static rehydrate(input: {
    id: ChangeStackId;
    origin: StackOrigin;
    taskId: TaskId | null;
    teamId: TeamId | null;
    trial: boolean;
    workspaceId: WorkspaceId;
    owner: string;
    repository: RepositoryName | null;
    base: CommitSha | null;
    diff: Diff;
    facts: StackFacts;
    cohorts: readonly StackCohort[];
    progress: StackProgress;
    job: PendingJob;
    request: CheckRequest | null;
    redrafting: boolean;
    usage: ModelUsage;
    previous: ChangeStackId | null;
    removed: readonly RemovedLayer[];
    problems: readonly StackProblem[];
    held: boolean;
    version: number;
  }): ChangeStack {
    assertComplete(input.progress, input.diff, input.cohorts);
    assertHeldOnlyUndrafted(input);
    assertOneOwner('change stack', input);
    if (pushedOutsideTask(input.origin, input)) {
      throw new InconsistentStateError('change stack', PUSHED_OUTSIDE_TASK);
    }
    assertRevisedOnlyWithPrevious(input);

    return new ChangeStack(
      input.id,
      input.origin,
      input.taskId,
      input.teamId,
      input.trial,
      input.workspaceId,
      input.owner,
      input.repository,
      input.base,
      input.diff,
      input.facts,
      input.cohorts,
      input.progress,
      input.job,
      input.request,
      input.redrafting,
      input.usage,
      input.previous,
      input.removed,
      input.problems,
      input.held,
      input.version,
    );
  }

  get visibility(): StackVisibility | null {
    return visibilityOf(this);
  }

  get runId(): RunId | null {
    return StackOrigin.runOf(this.origin);
  }

  get state(): ChangeStackState {
    return this.progress.state;
  }

  get failure(): StackFailure | null {
    return this.progress.failure;
  }

  get startedAt(): Date {
    return this.progress.startedAt;
  }

  get completedAt(): Date | null {
    return this.progress.completedAt;
  }

  /** A trial's stack is read by no person, so no session drafts it: only its check counts. */
  get needsModel(): boolean {
    return !this.trial && placedHunks(this.facts).length > 0;
  }

  get hasPendingJob(): boolean {
    return (this.state === 'generating' && !this.held) || this.redrafting;
  }

  /** Lets a held stack be drafted, because someone is about to look at it. */
  want(): ChangeStack {
    return this.held
      ? this.with({ held: false, job: PendingJob.fresh() })
      : this;
  }

  /** Whether it shows the same change as `other`, a stack of the same task and repository, so one draft serves both. */
  sameChangeAs(other: ChangeStack): boolean {
    return (
      !other.id.equals(this.id) &&
      this.taskId !== null &&
      other.taskId?.equals(this.taskId) === true &&
      RepositoryName.same(other.repository, this.repository) &&
      PreviousStack.of(other, this).diffUnchanged
    );
  }

  get jobExhausted(): boolean {
    return this.job.exhausted;
  }

  entries(): readonly CheckEntry[] {
    return generatedEntries(this.diff, this.cohorts, this.facts);
  }

  layers(): readonly LayerId[] {
    return this.cohorts
      .filter((cohort) => cohort.kind === 'change')
      .flatMap((cohort) => cohort.layers)
      .map((layer) => layer.id);
  }

  question(id: QuestionId): LayerQuestion {
    const found =
      this.state === 'ready'
        ? this.cohorts
            .flatMap((cohort) => cohort.layers)
            .flatMap((layer) => layer.questions)
            .find((each) => each.id === id)
        : undefined;

    if (!found) {
      throw new UnknownQuestionError();
    }

    return found;
  }

  citedBy(question: LayerQuestion): CitedHunk[] {
    return question.hunks.flatMap((id) => {
      const file = this.diff.fileOf(id);
      const hunk = file?.hunks.find((each) => each.id === id);

      return file && hunk ? [{ path: file.path, patch: hunk.patch }] : [];
    });
  }

  checkSteps(entries: readonly CheckEntry[]): CheckStep[] {
    return checkStepsOf({
      hunks: this.diff.hunks.map((hunk) => hunk.id),
      facts: this.facts,
      cohorts: this.cohorts,
      entries,
    });
  }

  recordModel(call: ModelCall | null): ChangeStack {
    return call ? this.with({ usage: this.usage.with(call) }) : this;
  }

  requestRedraft(): ChangeStack {
    return this.state === 'ready' &&
      CHANGE_STACK_REDRAFT_LIFECYCLE.can('request', this.redraft)
      ? this.with({
          redrafting: this.redraftingAfter('request'),
          job: PendingJob.fresh(),
        })
      : this;
  }

  leaseJob(now: Date): ChangeStack {
    if (!this.hasPendingJob) {
      throw InvalidChangeStackError.because(
        'has nothing to generate or redraft',
      );
    }
    if (!this.job.isDue(now) || this.job.exhausted) {
      throw InvalidChangeStackError.because(
        'cannot be generated or redrafted again yet',
      );
    }

    return this.with({ job: this.job.lease(now) });
  }

  scheduleRetry(now: Date): ChangeStack {
    if (!this.hasPendingJob) {
      return this;
    }

    return this.job.exhausted
      ? this.deadLetter(now)
      : this.with({ job: this.job.scheduleRetry(now) });
  }

  deadLetter(now: Date): ChangeStack {
    return this.stopWith('not-generated', now);
  }

  renewJobLease(now: Date): ChangeStack {
    if (!this.hasPendingJob) {
      throw InvalidChangeStackError.because(
        'has nothing to generate or redraft',
      );
    }

    return this.with({ job: this.job.renewLease(now) });
  }

  waitJob(now: Date): ChangeStack {
    return this.hasPendingJob ? this.with({ job: this.job.wait(now) }) : this;
  }

  /** The session that drafts it now: a retried job drafts in a new round, a job that waits keeps its round. */
  draftingRound(): DraftingRound {
    this.assertProposable();

    return DraftingRound.draft(this.id, this.job.attempts);
  }

  /** The session that redrafts it now, to fix the layers `check` found failing. */
  redraftingRound(check: StackCheckId): DraftingRound {
    if (!this.redrafting || !check.stackId.equals(this.id)) {
      throw InvalidChangeStackError.because('is not being redrafted');
    }

    return DraftingRound.redraft(check, this.job.attempts);
  }

  /**
   * Looks again now at the session it waits for, because that session settled. A round of another stack, or one that
   * drafts what it no longer drafts, wakes nothing; a job that does not wait stays as it is.
   */
  wake(round: DraftingRound, now: Date): ChangeStack {
    const drafting = round.redrafting
      ? this.redrafting
      : this.state === 'generating';

    if (!round.stackId.equals(this.id) || !drafting) {
      return this;
    }

    const job = this.job.wake(now);

    return job === this.job ? this : this.with({ job });
  }

  /**
   * Settles a draft that its session failed to give. A failure the same session would meet again stops the stack
   * without a draft; any other failure drafts it again later, until the attempts run out.
   */
  settleUndrafted(failure: SessionFailure, now: Date): ChangeStack {
    return failure.lasting ? this.stopUndrafted(now) : this.scheduleRetry(now);
  }

  /** Drafts it again later, telling the next draft what the last one broke; stops once the attempts run out. */
  retryForBrokenRules(
    problems: readonly StackProblem[],
    now: Date,
  ): ChangeStack {
    if (!this.hasPendingJob) {
      return this;
    }

    return this.job.exhausted
      ? this.stopForBrokenRules(now)
      : this.with({ problems, job: this.job.scheduleRetry(now) });
  }

  /** Stops without a draft, as when no run can host the session drafting it. */
  stopUndrafted(now: Date): ChangeStack {
    return this.stopWith('not-generated', now);
  }

  stopForBrokenRules(now: Date): ChangeStack {
    return this.stopWith('broke-rules', now);
  }

  redraftFor(check: StackCheck | null): RedraftRequest | null {
    return this.redrafting && check ? redraftRequestOf(this, check) : null;
  }

  private stopWith(failure: ProducedStackFailure, now: Date): ChangeStack {
    return CHANGE_STACK_LIFECYCLE.can('fail', this.state)
      ? this.fail(failure, now)
      : this.stopRedrafting();
  }

  redrafted(
    cohorts: readonly DraftedCohort[],
    now: Date,
    options: Drafting = {},
  ): ChangeStack {
    CHANGE_STACK_REDRAFT_LIFECYCLE.next('finish', this.redraft);

    const previous = this.previousStack(options.previous);
    const ready = StackProposal.accepted({
      diff: this.diff,
      facts: this.facts,
      cohorts: this.arranged(cohorts),
      changeLayersAtLeast: changeLayerCount(this.cohorts),
      previous,
    });

    const redrafted = this.with({
      cohorts: ready,
      removed: previous ? PreviousStack.removedFrom(previous, ready) : [],
      progress: this.progress.ready('redraft', now),
      job: PendingJob.fresh(),
      redrafting: this.redraftingAfter('finish'),
      problems: [],
    });

    redrafted.record(new ChangeStackRedrafted(this.id, this.runId));
    redrafted.recordReady(now);
    return redrafted;
  }

  stopRedrafting(): ChangeStack {
    if (!CHANGE_STACK_REDRAFT_LIFECYCLE.can('stop', this.redraft)) {
      return this;
    }

    const ended = this.with({
      redrafting: this.redraftingAfter('stop'),
      job: PendingJob.fresh(),
      problems: [],
    });
    ended.record(new ChangeStackRedraftingEnded(this.id, this.runId));
    return ended;
  }

  propose(
    cohorts: readonly DraftedCohort[],
    now: Date,
    options: Drafting = {},
  ): ChangeStack {
    this.assertProposable();

    const previous = this.previousStack(options.previous);

    return this.completed(
      StackProposal.accepted({
        diff: this.diff,
        facts: this.facts,
        cohorts: this.arranged(cohorts),
        previous,
      }),
      previous,
      now,
    );
  }

  completeWithoutDraft(now: Date, options: Drafting = {}): ChangeStack {
    if (this.needsModel) {
      throw InvalidChangeStackError.because('needs a draft');
    }
    if (!this.trial) {
      return this.propose([], now, options);
    }

    this.assertProposable();

    return this.completed(
      StackProposal.whole({ diff: this.diff, facts: this.facts }),
      this.previousStack(options.previous),
      now,
    );
  }

  private completed(
    ready: readonly StackCohort[],
    previous: PreviousStack | null,
    now: Date,
  ): ChangeStack {
    const completed = this.with({
      cohorts: ready,
      removed: previous ? PreviousStack.removedFrom(previous, ready) : [],
      progress: this.progress.ready('propose', now),
      job: PendingJob.fresh(),
      problems: [],
      held: false,
    });

    completed.record(
      new ChangeStackCompleted(this.id, this.runId, this.taskId, this.trial),
    );
    completed.recordReady(now);
    completed.recordTrialSettled();
    return completed;
  }

  previousStack(
    previous: ChangeStack | null | undefined,
  ): PreviousStack | null {
    if (!this.previous) {
      if (previous) {
        throw InvalidChangeStackError.because('follows no previous stack');
      }
      return null;
    }
    if (previous === undefined) {
      throw InvalidChangeStackError.because(
        'must be drafted with the stack it follows, or be told it is gone',
      );
    }
    if (previous && !this.previous.equals(previous.id)) {
      throw InvalidChangeStackError.because(
        'can be revised only against the stack it follows',
      );
    }

    return previous ? PreviousStack.of(previous, this) : null;
  }

  reusedFrom(previous: ChangeStack, now: Date): ChangeStack | null {
    this.assertProposable();
    const basis = this.previousStack(previous);

    return basis?.diffUnchanged
      ? this.proposedFrom(basis, now, previous)
      : null;
  }

  /** Takes the layers of `twin`, a ready stack of the same change, so it needs no session of its own. */
  copiedFrom(
    twin: ChangeStack,
    now: Date,
    options: Drafting = {},
  ): ChangeStack | null {
    this.assertProposable();

    if (twin.state !== 'ready' || !this.sameChangeAs(twin)) {
      return null;
    }

    return this.proposedFrom(
      PreviousStack.of(twin, this),
      now,
      options.previous,
    );
  }

  private proposedFrom(
    basis: PreviousStack,
    now: Date,
    previous: ChangeStack | null | undefined,
  ): ChangeStack | null {
    try {
      return this.propose(PreviousStack.reusedCohorts(basis), now, {
        previous,
      });
    } catch (error) {
      if (error instanceof InvalidChangeStackError) {
        return null;
      }
      throw error;
    }
  }

  private arranged(cohorts: readonly DraftedCohort[]): ProposedCohort[] {
    return arranged(this.diff, this.facts, DraftedStack.cohorts(cohorts));
  }

  private recordTrialSettled(): void {
    if (this.trial && this.runId) {
      this.record(new TrialStackSettled(this.id, this.runId, this.workspaceId));
    }
  }

  private recordReady(at: Date): void {
    if (!this.runId || !actsOutsideSpotlight(this)) {
      return;
    }

    this.record(
      new ChangeStackBecameReady(
        this.id,
        this.runId,
        this.taskId,
        this.workspaceId,
        RepositoryStack.of(this),
        this.cohorts.map((each) => ({
          kind: each.kind,
          title: each.title,
          intent: each.intent,
        })),
        at,
      ),
    );
  }

  private fail(failure: ProducedStackFailure, now: Date): ChangeStack {
    const failed = this.with({
      progress: this.progress.failed(failure, now),
      job: PendingJob.fresh(),
      problems: [],
      held: false,
    });

    failed.recordTrialSettled();

    return failed;
  }

  private assertProposable(): void {
    CHANGE_STACK_LIFECYCLE.next('propose', this.state);
  }

  private get redraft(): ChangeStackRedraftState {
    return this.redrafting ? 'redrafting' : 'idle';
  }

  private redraftingAfter(event: ChangeStackRedraftEvent): boolean {
    return (
      CHANGE_STACK_REDRAFT_LIFECYCLE.next(event, this.redraft) === 'redrafting'
    );
  }

  private with(change: {
    cohorts?: readonly StackCohort[];
    progress?: StackProgress;
    job?: PendingJob;
    redrafting?: boolean;
    usage?: ModelUsage;
    removed?: readonly RemovedLayer[];
    problems?: readonly StackProblem[];
    held?: boolean;
  }): ChangeStack {
    const next = new ChangeStack(
      this.id,
      this.origin,
      this.taskId,
      this.teamId,
      this.trial,
      this.workspaceId,
      this.owner,
      this.repository,
      this.base,
      this.diff,
      this.facts,
      change.cohorts ?? this.cohorts,
      change.progress ?? this.progress,
      change.job ?? this.job,
      this.request,
      change.redrafting ?? this.redrafting,
      change.usage ?? this.usage,
      this.previous,
      change.removed ?? this.removed,
      change.problems ?? this.problems,
      change.held ?? this.held,
      this.version,
    );

    assertHeldOnlyUndrafted(next);
    next.inheritEvents(this);

    return next;
  }
}
