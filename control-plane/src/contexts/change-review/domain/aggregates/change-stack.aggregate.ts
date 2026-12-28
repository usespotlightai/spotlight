import type { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import { ChangeStackBecameReady } from '@change-review/domain/events/change-stack-became-ready.event';
import { ChangeStackCompleted } from '@change-review/domain/events/change-stack-completed.event';
import { ChangeStackFailed } from '@change-review/domain/events/change-stack-failed.event';
import { ChangeStackHeld } from '@change-review/domain/events/change-stack-held.event';
import { ChangeStackRedrafted } from '@change-review/domain/events/change-stack-redrafted.event';
import { ChangeStackRedraftingEnded } from '@change-review/domain/events/change-stack-redrafting-ended.event';
import { ChangeStackTooLarge } from '@change-review/domain/events/change-stack-too-large.event';
import { TrialStackSettled } from '@change-review/domain/events/trial-stack-settled.event';
import { GenerationRefusedError } from '@change-review/domain/exceptions/generation-refused.error';
import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { NoStackOwnerError } from '@change-review/domain/exceptions/no-stack-owner.error';
import { NoStackWithoutCheckoutsError } from '@change-review/domain/exceptions/no-stack-without-checkouts.error';
import { QuestionChangedError } from '@change-review/domain/exceptions/question-changed.error';
import { UnknownQuestionError } from '@change-review/domain/exceptions/unknown-question.error';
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
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import { DraftingJob } from '@change-review/domain/value-objects/drafting-job.vo';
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
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import type {
  LayerId,
  QuestionId,
} from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import type { StackProblem } from '@change-review/domain/value-objects/stack-problem.vo';
import {
  canBeGeneratedAgain,
  type ProducedStackFailure,
  type StackFailure,
} from '@change-review/domain/value-objects/stack-progress.vo';
import {
  type StackVisibility,
  visibilityOf,
} from '@change-review/domain/value-objects/stack-visibility.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import {
  type ModelCall,
  ModelUsage,
} from '@shared-kernel/domain/value-objects/model-usage.vo';
import type { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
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

const assertUnreadOnlyTooLarge = (
  stage: ChangeStackStage,
  diff: Diff,
): void => {
  if (
    diff.isUnread &&
    !(stage.kind === 'failed' && stage.failure === 'too-large')
  ) {
    throw new InconsistentStateError(
      'change stack',
      'has no diff, yet did not fail as too large',
    );
  }
};

const PUSHED_OUTSIDE_TASK = 'comes from a push, yet belongs to no task';

const pushedOutsideTask = (
  origin: StackOrigin,
  owner: { readonly taskId: TaskId | null },
): boolean => origin.kind === 'push' && !owner.taskId;

export type ChangeStackStage = StateOf<
  ChangeStackState,
  {
    /** Waits to be drafted until a person is about to look at it, so a change superseded before then costs no session. */
    generating: { held: boolean };
    ready: {
      completedAt: Date;
      redrafting: boolean;
      cohorts: readonly StackCohort[];
      removed: readonly RemovedLayer[];
    };
    failed: { completedAt: Date; failure: StackFailure };
  }
>;

const assertComplete = (stage: ChangeStackStage, diff: Diff): void => {
  const wrong = (problem: string): never => {
    throw new InconsistentStateError('change stack', problem);
  };

  if (stage.kind !== 'ready') {
    return;
  }

  const { cohorts } = stage;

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

interface StartedStack {
  readonly id: ChangeStackId;
  readonly origin: StackOrigin;
  readonly taskId: TaskId | null;
  readonly teamOfRun: TeamId | null;
  readonly trial: boolean;
  readonly checkouts: number;
  readonly workspaceId: WorkspaceId;
  readonly owner: string;
  readonly repository: string | null;
  readonly base: string | null;
  readonly diff: Diff;
  readonly facts: StackFacts;
  readonly request: CheckRequest | null;
  readonly taskStacks?: readonly ChangeStack[];
  readonly now: Date;
}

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
    readonly stage: ChangeStackStage,
    readonly startedAt: Date,
    private readonly drafting: DraftingJob,
    readonly request: CheckRequest | null,
    readonly usage: ModelUsage,
    readonly previous: ChangeStackId | null,
    readonly problems: readonly StackProblem[],
    readonly version: number,
  ) {
    super();
  }

  static startGeneration(input: StartedStack): ChangeStack {
    if (input.diff.isUnread) {
      throw InvalidChangeStackError.because('needs a diff to be drafted from');
    }

    return ChangeStack.started(input);
  }

  private static started(input: StartedStack): ChangeStack {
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
      { kind: 'generating', held },
      input.now,
      DraftingJob.fresh(),
      input.request,
      ModelUsage.none(),
      previous?.id ?? null,
      [],
      0,
    );

    if (owner.taskId && held) {
      started.record(new ChangeStackHeld(input.id, owner.taskId));
    }

    return started;
  }

  static tooLarge(
    input: Omit<StartedStack, 'diff' | 'facts' | 'taskStacks'>,
  ): ChangeStack {
    const failed = ChangeStack.started({
      ...input,
      diff: Diff.unread(),
      facts: StackFacts.none(),
    }).fail('too-large', input.now);

    failed.record(
      new ChangeStackTooLarge(
        failed.id,
        failed.runId,
        failed.taskId,
        failed.trial,
      ),
    );

    return failed;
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
    stage: ChangeStackStage;
    startedAt: Date;
    job: PendingJob;
    session: number | null;
    request: CheckRequest | null;
    usage: ModelUsage;
    previous: ChangeStackId | null;
    problems: readonly StackProblem[];
    version: number;
  }): ChangeStack {
    assertComplete(input.stage, input.diff);
    assertUnreadOnlyTooLarge(input.stage, input.diff);
    assertOneOwner('change stack', input);
    if (pushedOutsideTask(input.origin, input)) {
      throw new InconsistentStateError('change stack', PUSHED_OUTSIDE_TASK);
    }
    assertRevisedOnlyWithPrevious({
      previous: input.previous,
      ...ChangeStack.layoutOf(input.stage),
    });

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
      input.stage,
      input.startedAt,
      DraftingJob.rehydrate(input.job, input.session),
      input.request,
      input.usage,
      input.previous,
      input.problems,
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
    return this.stage.kind;
  }

  get cohorts(): readonly StackCohort[] {
    return ChangeStack.layoutOf(this.stage).cohorts;
  }

  get removed(): readonly RemovedLayer[] {
    return ChangeStack.layoutOf(this.stage).removed;
  }

  get failure(): StackFailure | null {
    return this.stage.kind === 'failed' ? this.stage.failure : null;
  }

  get completedAt(): Date | null {
    return this.stage.kind === 'generating' ? null : this.stage.completedAt;
  }

  get held(): boolean {
    return this.stage.kind === 'generating' && this.stage.held;
  }

  get redrafting(): boolean {
    return this.stage.kind === 'ready' && this.stage.redrafting;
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
    const { stage } = this;

    return stage.kind === 'generating' && stage.held
      ? this.with({
          stage: { ...stage, held: false },
          drafting: DraftingJob.fresh(),
        })
      : this;
  }

  /** Drafts it once more after it failed, because a person asked for it. That costs one session at most. */
  generateAgain(): ChangeStack {
    if (!canBeGeneratedAgain(this)) {
      throw GenerationRefusedError.of(this);
    }

    return this.with({
      stage: {
        kind: CHANGE_STACK_LIFECYCLE.next('generateAgain', this.state),
        held: false,
      },
      drafting: this.drafting.again(),
    });
  }

  /**
   * Whether Spotlight may go on from its layers by itself with more sessions: mend them, or release held stacks of the
   * same change, which may be drafted and mended in turn. Not when a person asked for them, here or for the stack they
   * are copied from: that person agreed to one session.
   */
  get mayLeadToSessions(): boolean {
    return !this.drafting.byPerson;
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

  get job(): PendingJob {
    return this.drafting.job;
  }

  /** The number of the session it works on, null when the next one is still to be numbered. */
  get session(): number | null {
    return this.drafting.session;
  }

  get jobExhausted(): boolean {
    return this.drafting.exhausted;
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

  /** The question in that place; `asked` is how the person who answers read it, when they say so. */
  question(id: QuestionId, asked: string | null = null): LayerQuestion {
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
    if (asked !== null && asked !== found.question) {
      throw new QuestionChangedError();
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
    const { stage } = this;

    return stage.kind === 'ready' && !stage.redrafting && this.mayLeadToSessions
      ? this.with({
          stage: { ...stage, redrafting: true },
          drafting: DraftingJob.fresh(),
        })
      : this;
  }

  leaseJob(now: Date): ChangeStack {
    if (!this.hasPendingJob) {
      throw InvalidChangeStackError.because(
        'has nothing to generate or redraft',
      );
    }
    if (!this.job.isDue(now) || this.jobExhausted) {
      throw InvalidChangeStackError.because(
        'cannot be generated or redrafted again yet',
      );
    }

    return this.with({ drafting: this.drafting.lease(now) });
  }

  scheduleRetry(now: Date): ChangeStack {
    if (!this.hasPendingJob) {
      return this;
    }

    return this.jobExhausted
      ? this.deadLetter(now)
      : this.with({ drafting: this.drafting.scheduleRetry(now) });
  }

  deadLetter(now: Date): ChangeStack {
    return this.stopWith(this.noDraftFor('not-generated'), now);
  }

  renewJobLease(now: Date): ChangeStack {
    if (!this.hasPendingJob) {
      throw InvalidChangeStackError.because(
        'has nothing to generate or redraft',
      );
    }

    return this.with({ drafting: this.drafting.renewLease(now) });
  }

  waitJob(now: Date): ChangeStack {
    return this.hasPendingJob
      ? this.with({ drafting: this.drafting.wait(now) })
      : this;
  }

  /** Whether a session is about to be asked for to draft it. */
  get asksForDraft(): boolean {
    return this.state === 'generating' && this.drafting.unasked;
  }

  /** Whether a session is still to be asked for to draft it, once a server takes it up. */
  get awaitsDraft(): boolean {
    return (
      this.state === 'generating' && !this.held && this.drafting.awaitsSession
    );
  }

  /** When a server takes it up for its next session. Null when one is asked for already, when it is due, or none follows. */
  restsUntil(now: Date): Date | null {
    return this.awaitsDraft && !this.job.isDue(now)
      ? this.job.nextAttemptAt
      : null;
  }

  /** Since when a session drafts or redrafts it, null when none does. */
  get draftedSince(): Date | null {
    return this.hasPendingJob ? this.drafting.askedAt : null;
  }

  /** Lets another stack be drafted first, and looks again in a while. */
  stepBack(now: Date): ChangeStack {
    return this.with({ drafting: this.drafting.stepBack(now) });
  }

  /** The session that drafts it now: a retried job drafts in a new round, one that waits or was cut off keeps its round. */
  draftingRound(): DraftingRound {
    this.assertProposable();

    return DraftingRound.draft(this.id, this.drafting.round);
  }

  /** The session that redrafts it now, to fix the layers `check` found failing. */
  redraftingRound(check: StackCheckId): DraftingRound {
    if (!this.redrafting || !check.stackId.equals(this.id)) {
      throw InvalidChangeStackError.because('is not being redrafted');
    }

    return DraftingRound.redraft(check, this.drafting.round);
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
    const woken = this.drafting.wake(now);

    return woken === this.drafting ? this : this.with({ drafting: woken });
  }

  /**
   * Settles a draft that its session failed to give. A failure the same session would meet again stops the stack
   * without a draft; any other failure drafts it again later, until the attempts run out. The session of a lost server
   * says little about the next one; after a lasting failure that one is the last. Once the day to wait is over, no
   * other session is asked for, and neither after the one a person asked for.
   */
  settleUndrafted(failure: SessionFailure, now: Date): ChangeStack {
    if (this.drafting.byPerson) {
      return this.deadLetter(now);
    }

    if (this.hasPendingJob && this.drafting.takesOver) {
      return this.with({
        drafting: failure.lasting
          ? this.drafting.askOnceMore(now)
          : this.drafting.askAnew(now),
      });
    }

    return failure.lasting ? this.stopUndrafted(now) : this.scheduleRetry(now);
  }

  /**
   * Drafts it again later, telling the next draft what the last one broke; stops once the attempts run out, or after the
   * one session a person asked for.
   */
  retryForBrokenRules(
    problems: readonly StackProblem[],
    now: Date,
  ): ChangeStack {
    if (!this.hasPendingJob) {
      return this;
    }

    if (this.drafting.takesOver) {
      return this.with({ problems, drafting: this.drafting.askAnew(now) });
    }

    return this.jobExhausted || this.drafting.byPerson
      ? this.stopForBrokenRules(now)
      : this.with({ problems, drafting: this.drafting.scheduleRetry(now) });
  }

  /** Stops without a draft, as when no run can host the session drafting it. */
  stopUndrafted(now: Date): ChangeStack {
    return this.stopWith('not-generated', now);
  }

  stopForBrokenRules(now: Date): ChangeStack {
    return this.stopWith(this.noDraftFor('broke-rules'), now);
  }

  redraftFor(check: StackCheck | null): RedraftRequest | null {
    return this.redrafting && check ? redraftRequestOf(this, check) : null;
  }

  private noDraftFor(failure: ProducedStackFailure): ProducedStackFailure {
    return this.drafting.waitedTooLong ? 'no-draft-in-time' : failure;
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
    const { stage } = this;

    if (stage.kind !== 'ready' || !stage.redrafting) {
      throw InvalidChangeStackError.because('is not being redrafted');
    }

    const previous = this.previousStack(options.previous);
    const ready = StackProposal.accepted({
      diff: this.diff,
      facts: this.facts,
      cohorts: this.arranged(cohorts),
      changeLayersAtLeast: changeLayerCount(this.cohorts),
      previous,
    });

    const redrafted = this.with({
      stage: {
        kind: CHANGE_STACK_LIFECYCLE.next('redraft', stage.kind),
        completedAt: now,
        redrafting: false,
        cohorts: ready,
        removed: previous ? PreviousStack.removedFrom(previous, ready) : [],
      },
      drafting: DraftingJob.fresh(),
      problems: [],
    });

    redrafted.record(new ChangeStackRedrafted(this.id, this.runId));
    redrafted.recordReady(now);
    return redrafted;
  }

  stopRedrafting(): ChangeStack {
    const { stage } = this;

    if (stage.kind !== 'ready' || !stage.redrafting) {
      return this;
    }

    const ended = this.with({
      stage: { ...stage, redrafting: false },
      drafting: DraftingJob.fresh(),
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
      stage: {
        kind: CHANGE_STACK_LIFECYCLE.next('propose', this.state),
        completedAt: now,
        redrafting: false,
        cohorts: ready,
        removed: previous ? PreviousStack.removedFrom(previous, ready) : [],
      },
      drafting: this.drafting.finish(),
      problems: [],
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
      ? this.proposedFrom(previous, basis, now, previous)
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
      twin,
      PreviousStack.of(twin, this),
      now,
      options.previous,
    );
  }

  private proposedFrom(
    source: ChangeStack,
    basis: PreviousStack,
    now: Date,
    previous: ChangeStack | null | undefined,
  ): ChangeStack | null {
    const copying = source.mayLeadToSessions
      ? this
      : this.with({ drafting: this.drafting.takesFromPerson() });

    try {
      return copying.propose(PreviousStack.reusedCohorts(basis), now, {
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
      stage: {
        kind: CHANGE_STACK_LIFECYCLE.next('fail', this.state),
        completedAt: now,
        failure,
      },
      drafting: this.drafting.finish(),
      problems: [],
    });

    if (failure !== 'too-large') {
      failed.record(
        new ChangeStackFailed(this.id, this.runId, this.taskId, this.trial),
      );
    }
    failed.recordTrialSettled();

    return failed;
  }

  private static layoutOf(stage: ChangeStackStage): {
    readonly cohorts: readonly StackCohort[];
    readonly removed: readonly RemovedLayer[];
  } {
    return stage.kind === 'ready'
      ? { cohorts: stage.cohorts, removed: stage.removed }
      : { cohorts: [], removed: [] };
  }

  private assertProposable(): void {
    CHANGE_STACK_LIFECYCLE.next('propose', this.state);
  }

  private with(change: {
    stage?: ChangeStackStage;
    drafting?: DraftingJob;
    usage?: ModelUsage;
    problems?: readonly StackProblem[];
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
      change.stage ?? this.stage,
      this.startedAt,
      change.drafting ?? this.drafting,
      this.request,
      change.usage ?? this.usage,
      this.previous,
      change.problems ?? this.problems,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
