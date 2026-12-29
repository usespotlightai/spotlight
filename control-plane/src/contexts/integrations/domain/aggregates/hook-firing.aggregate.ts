import { InvalidHookFiringTransitionError } from '@integrations/domain/exceptions/invalid-hook-firing-transition.error';
import {
  HOOK_FIRING_LIFECYCLE,
  type HookFiringState,
  refusedTo,
} from '@integrations/domain/lifecycles/hook-firing.lifecycle';
import { DELIVERING } from '@integrations/domain/services/delivery-retry';
import {
  loopStopFor,
  RECENT_MS,
} from '@integrations/domain/services/loop-guard';
import type {
  CausalChain,
  CauseLink,
} from '@integrations/domain/value-objects/causal-chain.vo';
import type { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import type {
  ChangedPaths,
  HookEventFacts,
} from '@integrations/domain/value-objects/hook-event-facts.vo';
import {
  HookEvent,
  type HookEventName,
} from '@integrations/domain/value-objects/hook-event.vo';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import type { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import type { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import type { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import type {
  HookStepOutcome,
  WaitingHookStep,
} from '@integrations/domain/value-objects/hook-step-outcome.vo';
import type { Hook } from '@integrations/domain/value-objects/hook.vo';
import type { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface NextHookStep {
  readonly name: HookStepName;
  readonly earlier: readonly HookStepOutcome[];
  readonly resuming: WaitingHookStep | null;
}

export const HOOK_FIRING_SKIPS = ['hook-deleted', 'no-longer-matches'] as const;

export type HookFiringSkip = (typeof HOOK_FIRING_SKIPS)[number];

export type HookFiringProgress = StateOf<
  HookFiringState,
  {
    pending: { dueAt: Date; failure: HookFailure | null };
    working: { claimedAt: Date; failure: HookFailure | null };
    done: { at: Date; failure: HookFailure | null };
    failed: { at: Date; failure: HookFailure };
    superseded: { at: Date; failure: HookFailure };
    skipped: {
      at: Date;
      because: HookFiringSkip;
      failure: HookFailure | null;
    };
  }
>;

type WorkingHookFiring = Extract<HookFiringProgress, { kind: 'working' }>;

export interface HookFiringRepeats {
  readonly hookId: HookDefinitionId;
  readonly taskId: TaskId;
  readonly link: CauseLink;
  readonly since: Date;
  readonly before: { readonly firedAt: Date; readonly id: HookFiringId };
}

interface Fired {
  readonly id: HookFiringId;
  readonly hookId: HookDefinitionId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly taskId: TaskId;
  readonly run: RunAttemptRef | null;
  readonly stationKey: StationKey;
  readonly on: HookEventName;
  readonly occurrence: HookOccurrenceKey;
  readonly firedAt: Date;
  readonly event: HookEventFacts;
  readonly matched: boolean;
  readonly cause: CausalChain;
  readonly link: CauseLink;
}

interface State extends Fired {
  readonly steps: readonly HookStepOutcome[];
  readonly progress: HookFiringProgress;
  readonly attempts: number;
  readonly version: number;
}

const LEASE_MS = 10 * 60 * 1000;

const WAIT_AGAIN_MS = 2_000;

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const impossibleTrail = (steps: readonly HookStepOutcome[]): string | null => {
  const names = new Set(steps.map((step) => step.name.value));

  if (names.size !== steps.length) {
    return 'takes a step twice';
  }

  const unfinished = steps.slice(0, -1).find((step) => step.status !== 'done');

  return unfinished
    ? `took a step after ${unfinished.name.value} ended ${unfinished.status}`
    : null;
};

const isLoop = (failure: HookFailure | null): failure is HookFailure =>
  failure?.code === 'loop';

/** Why the condition of a hook had no answer. */
export interface ConditionUnanswered {
  readonly unanswered: string;
  readonly code: 'timeout' | 'too-large' | 'errored';
}

export interface FiringVersion {
  readonly id: HookFiringId;
  readonly version: number;
}

export interface FinishedFiring extends FiringVersion {
  readonly finishedAt: Date;
}

export class HookFiring extends EventRecorder {
  private constructor(private readonly state: State) {
    super();
  }

  static fire(input: Fired): HookFiring {
    if (input.event.on !== input.on) {
      throw new InvalidHookFiringTransitionError(
        `cannot fire on ${input.on} for a ${input.event.on} event`,
      );
    }

    return new HookFiring({
      ...input,
      steps: [],
      progress: { kind: 'pending', dueAt: input.firedAt, failure: null },
      attempts: 0,
      version: 0,
    });
  }

  static rehydrate(state: State): HookFiring {
    if (!Number.isInteger(state.version) || state.version < 1) {
      throw new InconsistentStateError(
        'hook firing',
        `has an impossible version (${state.version})`,
      );
    }

    if (!Number.isInteger(state.attempts) || state.attempts < 0) {
      throw new InconsistentStateError(
        'hook firing',
        `was attempted ${state.attempts} times`,
      );
    }

    const trail = impossibleTrail(state.steps);

    if (nonEmpty(trail)) {
      throw new InconsistentStateError(
        'hook firing',
        `${trail} (${state.id.value})`,
      );
    }

    if (
      state.progress.kind === 'superseded' &&
      state.progress.failure.code !== 'superseded'
    ) {
      throw new InconsistentStateError(
        'hook firing',
        `was superseded without saying so (${state.id.value})`,
      );
    }

    if (state.event.on !== state.on) {
      throw new InconsistentStateError(
        'hook firing',
        `fired on ${state.on} for a ${state.event.on} event (${state.id.value})`,
      );
    }

    return new HookFiring(state);
  }

  static leaseExpiredBefore(now: Date): Date {
    return new Date(now.getTime() - LEASE_MS);
  }

  static retentionCutoff(now: Date): Date {
    return new Date(now.getTime() - RETENTION_MS);
  }

  static isPastRetention({ finishedAt }: FinishedFiring, now: Date): boolean {
    return finishedAt.getTime() + RETENTION_MS <= now.getTime();
  }

  get id(): HookFiringId {
    return this.state.id;
  }

  get hookId(): HookDefinitionId {
    return this.state.hookId;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get taskId(): TaskId {
    return this.state.taskId;
  }

  get run(): RunAttemptRef | null {
    return this.state.run;
  }

  get runId(): RunId | null {
    return this.state.run?.runId ?? null;
  }

  get stationKey(): StationKey {
    return this.state.stationKey;
  }

  get on(): HookEventName {
    return this.state.on;
  }

  get occurrence(): HookOccurrenceKey {
    return this.state.occurrence;
  }

  get firedAt(): Date {
    return this.state.firedAt;
  }

  get event(): HookEventFacts {
    return this.state.event;
  }

  get matched(): boolean {
    return this.state.matched;
  }

  get cause(): CausalChain {
    return this.state.cause;
  }

  get link(): CauseLink {
    return this.state.link;
  }

  get steps(): readonly HookStepOutcome[] {
    return this.state.steps;
  }

  get progress(): HookFiringProgress {
    return this.state.progress;
  }

  get attempts(): number {
    return this.state.attempts;
  }

  get failure(): HookFailure | null {
    return this.state.progress.failure;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get finished(): boolean {
    return HOOK_FIRING_LIFECYCLE.isTerminal(this.kind);
  }

  get finishedAt(): Date | null {
    const { progress } = this.state;

    return progress.kind === 'pending' || progress.kind === 'working'
      ? null
      : progress.at;
  }

  get stoppedForLooping(): boolean {
    return isLoop(this.failure);
  }

  get loopNoticeKey(): string {
    return `loop:${this.state.id.value}`;
  }

  get repeatsCountedSince(): Date {
    return new Date(this.state.firedAt.getTime() - RECENT_MS);
  }

  get repeatsOf(): HookFiringRepeats {
    return {
      hookId: this.state.hookId,
      taskId: this.state.taskId,
      link: this.state.link,
      since: this.repeatsCountedSince,
      before: { firedAt: this.state.firedAt, id: this.state.id },
    };
  }

  get changesToRead(): {
    readonly repository: Repository;
    readonly pullRequest: PullRequestUrl;
  } | null {
    const { repository, pullRequest } = this.state.event;

    if (
      this.state.matched ||
      !HookEvent.of(this.state.on).matchedAfterChanges ||
      repository === null ||
      pullRequest === null
    ) {
      return null;
    }

    return { repository, pullRequest };
  }

  eventWithChanges(changed: ChangedPaths): HookEventFacts {
    return this.state.event.withChanges(changed);
  }

  isClaimableAt(now: Date): boolean {
    const { progress } = this.state;

    if (progress.kind === 'pending') {
      return progress.dueAt.getTime() <= now.getTime();
    }

    return (
      progress.kind === 'working' &&
      progress.claimedAt.getTime() <
        HookFiring.leaseExpiredBefore(now).getTime()
    );
  }

  claimed(now: Date): HookFiring {
    const { progress } = this.state;
    const kind = HOOK_FIRING_LIFECYCLE.next('claim', progress.kind);

    if (!this.isClaimableAt(now)) {
      throw new InvalidHookFiringTransitionError(
        progress.kind === 'working'
          ? 'is still claimed'
          : `cannot be claimed while ${progress.kind}`,
      );
    }

    return this.with({
      progress: { kind, claimedAt: now, failure: this.failure },
    });
  }

  // A step that waits comes first, wherever a change of the hook put it: what it sent is on its way, and must not go out again.
  nextStepOf(hook: Hook): NextHookStep | null {
    const taken = new Map(
      this.state.steps.map((step) => [step.name.value, step]),
    );
    const waiting = hook.steps.find(
      ({ name }) => taken.get(name.value)?.status === 'waiting',
    );
    const next =
      waiting ??
      hook.steps.find(({ name }) => taken.get(name.value)?.status !== 'done');

    if (!next) {
      return null;
    }

    const before = taken.get(next.name.value);

    return {
      name: next.name,
      earlier: hook.steps
        .slice(0, hook.steps.indexOf(next))
        .flatMap(({ name }) => {
          const step = taken.get(name.value);

          return step?.status === 'done' ? [step] : [];
        }),
      resuming: before?.status === 'waiting' ? before : null,
    };
  }

  stepTaken(hook: Hook, outcome: HookStepOutcome, now: Date): HookFiring {
    this.working('take a step');

    const next = this.nextStepOf(hook);

    if (next === null || !next.name.equals(outcome.name)) {
      throw new InvalidHookFiringTransitionError(
        `cannot take step ${outcome.name.value} now${next ? `. Step ${next.name.value} comes first` : '. Every step is done'}`,
      );
    }

    if (
      next.resuming !== null &&
      outcome.status === 'waiting' &&
      outcome.call !== next.resuming.call
    ) {
      throw new InvalidHookFiringTransitionError(
        `cannot wait on a second call at step ${outcome.name.value}`,
      );
    }

    const after = this.doneAfter(hook, outcome.name);
    // One that is not done ends the trail, also where the hook now has steps after it that are done.
    const steps =
      outcome.status === 'done'
        ? [...next.earlier, { ...outcome }, ...after]
        : [...next.earlier, ...after, { ...outcome }];

    return outcome.status === 'waiting'
      ? this.with({
          steps,
          progress: {
            kind: HOOK_FIRING_LIFECYCLE.next('wait', this.kind),
            dueAt: new Date(now.getTime() + WAIT_AGAIN_MS),
            failure: this.failure,
          },
        })
      : this.with({ steps });
  }

  recordMatch(event: HookEventFacts): HookFiring {
    this.working('be matched');

    if (this.state.matched) {
      throw new InvalidHookFiringTransitionError('was already matched');
    }

    if (event.on !== this.state.on) {
      throw new InvalidHookFiringTransitionError(
        `cannot be matched on a ${event.on} event`,
      );
    }

    return this.with({ event, matched: true });
  }

  hookBroken(hook: string, reason: string, now: Date): HookFiring {
    return this.failedWith(
      HookFailure.of('broken', `Hook ${hook} is broken. Reason: ${reason}`),
      now,
      false,
    );
  }

  conditionUnanswered(
    hook: string,
    { unanswered, code }: ConditionUnanswered,
    now: Date,
  ): HookFiring {
    return this.failedWith(
      HookFailure.of(
        code,
        `The condition of hook ${hook} ${unanswered}, so the hook did not run.`,
      ),
      now,
      false,
    );
  }

  taskGone(now: Date): HookFiring {
    return this.failedWith(
      HookFailure.of(
        'superseded',
        'The task of this hook firing no longer exists.',
      ),
      now,
      false,
    );
  }

  loopStop(hook: string, recentRepeats: number): HookFailure | null {
    if (isLoop(this.failure)) {
      return this.failure;
    }

    if (this.state.steps.length > 0) {
      return null;
    }

    const stop = loopStopFor({
      chain: this.state.cause,
      firing: this.state.link,
      recentRepeats,
    });

    return stop
      ? HookFailure.of(
          'loop',
          `Hook ${hook} was stopped to prevent a loop. ${stop.description}`,
        )
      : null;
  }

  stopForLoop(loop: HookFailure): HookFiring {
    const working = this.working('be stopped');

    if (loop.code !== 'loop') {
      throw new InvalidHookFiringTransitionError(
        `cannot be stopped for a loop by a ${loop.code} failure`,
      );
    }

    if (isLoop(working.failure)) {
      return this;
    }

    return this.with({ progress: { ...working, failure: loop } });
  }

  markLoopNotified(now: Date, superseded: boolean): HookFiring {
    HOOK_FIRING_LIFECYCLE.next(
      superseded ? 'supersede' : 'fail',
      this.kind,
      refusedTo('be marked as notified of a loop'),
    );

    const loop = this.failure;

    if (!isLoop(loop)) {
      throw new InvalidHookFiringTransitionError(
        'cannot be reported as a loop before it is stopped for one',
      );
    }

    return this.ended(superseded ? loop.superseded() : loop, now);
  }

  willRetry(failure: HookFailure, now: Date): boolean {
    return this.retryOf(failure, now).at !== null;
  }

  failedWith(
    failure: HookFailure,
    now: Date,
    taskMovedOn: boolean,
  ): HookFiring {
    const { recorded, at } = this.retryOf(failure, now);

    if (at) {
      return this.with({
        progress: {
          kind: HOOK_FIRING_LIFECYCLE.next('retry', this.kind),
          dueAt: at,
          failure: recorded,
        },
        attempts: this.state.attempts + 1,
      });
    }

    return this.ended(
      taskMovedOn && recorded === failure ? failure.superseded() : recorded,
      now,
    );
  }

  worked(now: Date): HookFiring {
    return this.with({
      progress: {
        kind: HOOK_FIRING_LIFECYCLE.next('complete', this.kind),
        at: now,
        failure: this.failure,
      },
      attempts: this.state.attempts + 1,
    });
  }

  skipped(because: HookFiringSkip, now: Date): HookFiring {
    return this.with({
      progress: {
        kind: HOOK_FIRING_LIFECYCLE.next('skip', this.kind),
        at: now,
        because,
        failure: this.failure,
      },
      attempts: this.state.attempts + 1,
    });
  }

  private doneAfter(hook: Hook, step: HookStepName): HookStepOutcome[] {
    const names = hook.steps.map((each) => each.name.value);
    const taken = new Map(
      this.state.steps.map((each) => [each.name.value, each]),
    );

    return names.slice(names.indexOf(step.value) + 1).flatMap((name) => {
      const before = taken.get(name);

      return before?.status === 'done' ? [before] : [];
    });
  }

  private retryOf(
    failure: HookFailure,
    now: Date,
  ): { readonly recorded: HookFailure; readonly at: Date | null } {
    const attempts = this.state.attempts + 1;
    const loop = this.failure;

    return isLoop(loop) && failure.retry.allowsRetry
      ? { recorded: loop, at: DELIVERING.nextAttemptAt(attempts, now) }
      : { recorded: failure, at: failure.nextAttemptAfter(attempts, now) };
  }

  private ended(failure: HookFailure, now: Date): HookFiring {
    return this.with({
      progress:
        failure.code === 'superseded'
          ? {
              kind: HOOK_FIRING_LIFECYCLE.next('supersede', this.kind),
              at: now,
              failure,
            }
          : {
              kind: HOOK_FIRING_LIFECYCLE.next('fail', this.kind),
              at: now,
              failure,
            },
      attempts: this.state.attempts + 1,
    });
  }

  private get kind(): HookFiringState {
    return this.state.progress.kind;
  }

  private working(doing: string): WorkingHookFiring {
    const { progress } = this.state;

    if (progress.kind !== 'working') {
      throw refusedTo(doing)({ from: progress.kind });
    }

    return progress;
  }

  private with(part: Partial<State>): HookFiring {
    const next = new HookFiring({ ...this.state, ...part });

    next.inheritEvents(this);

    return next;
  }
}
