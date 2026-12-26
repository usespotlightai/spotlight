import { distinct } from '@shared-kernel/domain/distinct';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DispatchBriefed } from '@work/domain/events/dispatch-briefed.event';
import { DispatchEnded } from '@work/domain/events/dispatch-ended.event';
import { DispatchOrdered } from '@work/domain/events/dispatch-ordered.event';
import { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import { DispatchSuperseded } from '@work/domain/events/dispatch-superseded.event';
import { InvalidDispatchTransitionError } from '@work/domain/exceptions/invalid-dispatch-transition.error';
import {
  DISPATCH_LIFECYCLE,
  type DispatchStatus,
} from '@work/domain/lifecycles/dispatch.lifecycle';
import { handsOverOnEnd } from '@work/domain/services/hand-over';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import type { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import type { DispatchEnding } from '@work/domain/value-objects/dispatch-ending.vo';
import type { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';
import type { DispatchRefusal } from '@work/domain/value-objects/dispatch-refusal';
import {
  type DispatchSubject,
  stationOfDispatch,
  taskOfDispatch,
} from '@work/domain/value-objects/dispatch-subject';
import type { DispatchVariant } from '@work/domain/value-objects/dispatch-variant';
import type { StationConfig } from '@work/domain/value-objects/station-config.vo';

export type DispatchStage = StateOf<
  DispatchStatus,
  {
    ordered: { readonly order: DispatchOrder };
    enqueued: object;
    refused: { readonly because: DispatchRefusal };
  }
>;

interface DispatchState {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId | null;
  readonly subject: DispatchSubject;
  readonly briefedTask: BriefedTask | null;
  readonly briefing: string | null;
  readonly briefedMemories: BriefedMemories;
  readonly configuredAs: StationConfig | null;
  readonly variant: DispatchVariant | null;
  readonly repositories: readonly Repository[];
  readonly toolsOnMarks: readonly Tool[];
  readonly orderedAt: Date;
  readonly stage: DispatchStage;
  readonly detachedAt: Date | null;
  readonly ending: DispatchEnding | null;
  readonly superseded: boolean;
  readonly version: number;
}

type Ordering = Pick<
  DispatchState,
  'id' | 'workspaceId' | 'teamId' | 'subject' | 'configuredAs'
> & {
  readonly variant?: DispatchVariant | null;
  readonly briefedTask?: BriefedTask | null;
  readonly briefing?: string | null;
  readonly briefedMemories?: BriefedMemories;
  readonly repositories?: readonly Repository[];
  readonly toolsOnMarks?: readonly Tool[];
  readonly now: Date;
};

export interface DispatchToolChange {
  readonly dispatch: Dispatch;
  readonly added: readonly Tool[];
  readonly removed: readonly Tool[];
}

const problemOf = (state: DispatchState): string | null => {
  const station = stationOfDispatch(state.subject);

  if (state.configuredAs && !station) {
    return 'records a station config but works at no station';
  }

  if (state.repositories.length > 0 && state.subject.kind !== 'task') {
    return 'records the repositories its task checks out but works no task';
  }

  if (
    state.repositories.some(
      (each, at) =>
        state.repositories.findIndex((other) => other.equals(each)) !== at,
    )
  ) {
    return 'records a repository it checks out twice';
  }

  if (state.toolsOnMarks.length > 0 && state.subject.kind !== 'task') {
    return 'records tools enabled on its task’s marks but works no task';
  }

  if (
    state.toolsOnMarks.some(
      (each, at) =>
        state.configuredAs?.lists(each) === true ||
        state.toolsOnMarks.findIndex((other) => other.equals(each)) !== at,
    )
  ) {
    return 'records a tool enabled on its task’s marks twice, or one its station config lists';
  }

  if (state.variant && (state.subject.kind !== 'task' || !state.configuredAs)) {
    return 'runs a station variant without a task or a station config';
  }

  if (state.subject.kind === 'trial' && !state.configuredAs) {
    return 'tries a station without the station config it tries';
  }

  if (state.briefedTask && !station?.equals(state.briefedTask.stationId)) {
    return 'records a task briefed at another station';
  }

  const { stage } = state;

  if (state.superseded && state.subject.kind !== 'task') {
    return 'is superseded though no task holds it';
  }

  if (state.superseded && !(state.detachedAt && state.ending?.failed)) {
    return 'is superseded though its task held it or it did not fail';
  }

  if (
    stage.kind === 'ordered' &&
    !stage.order.fits(state.subject.kind, state.id)
  ) {
    return 'carries the order of another run';
  }

  if (state.subject.kind === 'trial' && stage.kind === 'enqueued') {
    return 'is a trial, which its requester enqueues, yet records an enqueue';
  }

  return null;
};

const later = (one: Date, other: Date): Date =>
  one.getTime() >= other.getTime() ? one : other;

export class Dispatch extends EventRecorder {
  private constructor(private readonly state: DispatchState) {
    super();
  }

  static ordered(
    input: Ordering & { readonly order: DispatchOrder },
  ): Dispatch {
    const dispatch = Dispatch.created(Dispatch.workedBy(input), {
      kind: 'ordered',
      order: input.order,
    });

    dispatch.record(new DispatchOrdered(input.id, input.workspaceId));

    return dispatch;
  }

  static unorderable(input: Ordering): Dispatch {
    const refused = Dispatch.created(Dispatch.workedBy(input), {
      kind: 'refused',
      because: 'no-order',
    });

    refused.recordRefusal('no-order');

    return refused;
  }

  static trialOrdered(
    input: Ordering & { readonly order: DispatchOrder },
  ): Dispatch {
    if (input.subject.kind !== 'trial') {
      throw new InvalidDispatchTransitionError(
        `Run ${input.id.value} works a task or a chat. Order it with ordered.`,
      );
    }

    return Dispatch.created(input, { kind: 'ordered', order: input.order });
  }

  private static workedBy(input: Ordering): Ordering {
    if (input.subject.kind === 'trial') {
      throw new InvalidDispatchTransitionError(
        `Run ${input.id.value} is a trial. Order it with trialOrdered.`,
      );
    }

    return input;
  }

  private static created(input: Ordering, stage: DispatchStage): Dispatch {
    const state: DispatchState = {
      id: input.id,
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      subject: input.subject,
      briefedTask: input.briefedTask ?? null,
      briefing: input.briefing ?? null,
      briefedMemories: input.briefedMemories ?? BriefedMemories.none(),
      configuredAs: input.configuredAs,
      variant: input.variant ?? null,
      repositories: [...(input.repositories ?? [])],
      toolsOnMarks: input.toolsOnMarks ?? [],
      orderedAt: input.now,
      stage,
      detachedAt: null,
      ending: null,
      superseded: false,
      version: 0,
    };
    const problem = problemOf(state);

    if (nonEmpty(problem)) {
      throw new InvalidDispatchTransitionError(
        `Run ${input.id.value} ${problem}.`,
      );
    }

    return new Dispatch(state);
  }

  static rehydrate(state: DispatchState): Dispatch {
    const problem = problemOf(state);

    if (nonEmpty(problem)) {
      throw new InconsistentStateError('dispatch', problem);
    }

    if (state.version < 0) {
      throw new InconsistentStateError('dispatch', 'has a negative version');
    }

    return new Dispatch(state);
  }

  get id(): RunId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId | null {
    return this.state.teamId;
  }

  get subject(): DispatchSubject {
    return this.state.subject;
  }

  get stage(): DispatchStage {
    return this.state.stage;
  }

  get order(): DispatchOrder | null {
    const { stage } = this.state;

    return stage.kind === 'ordered' ? stage.order : null;
  }

  get briefedTask(): BriefedTask | null {
    return this.state.briefedTask;
  }

  get briefing(): string | null {
    return this.state.briefing;
  }

  get briefedMemories(): BriefedMemories {
    return this.state.briefedMemories;
  }

  get configuredAs(): StationConfig | null {
    return this.state.configuredAs;
  }

  get variant(): DispatchVariant | null {
    return this.state.variant;
  }

  // The repositories its task's run checks out, each by its full owner/name.
  get repositories(): readonly Repository[] {
    return this.state.repositories;
  }

  get toolsOnMarks(): readonly Tool[] {
    return this.state.toolsOnMarks;
  }

  get orderedAt(): Date {
    return this.state.orderedAt;
  }

  get enqueued(): boolean {
    return this.state.stage.kind === 'enqueued';
  }

  get refusedBecause(): DispatchRefusal | null {
    const { stage } = this.state;

    return stage.kind === 'refused' ? stage.because : null;
  }

  get detachedAt(): Date | null {
    return this.state.detachedAt;
  }

  get ending(): DispatchEnding | null {
    return this.state.ending;
  }

  get superseded(): boolean {
    return this.state.superseded;
  }

  get version(): number {
    return this.state.version;
  }

  get status(): DispatchStatus {
    return this.state.stage.kind;
  }

  get settled(): boolean {
    return DISPATCH_LIFECYCLE.isTerminal(this.status);
  }

  enqueuedAsRun(): Dispatch {
    if (this.state.subject.kind === 'trial') {
      throw new InvalidDispatchTransitionError(
        `Run ${this.id.value} is a trial. Its requester enqueues it.`,
      );
    }

    if (this.status === 'enqueued') {
      return this;
    }

    const enqueued = this.with({
      stage: {
        kind: DISPATCH_LIFECYCLE.next(
          'enqueue',
          this.status,
          () =>
            new InvalidDispatchTransitionError(
              `Run ${this.id.value} was refused. It cannot be enqueued.`,
            ),
        ),
      },
    });

    if (this.state.briefedMemories.briefed.length > 0) {
      enqueued.record(
        new DispatchBriefed(
          this.id,
          this.workspaceId,
          taskOfDispatch(this.state.subject),
          this.state.briefedMemories,
          this.state.subject.kind === 'task'
            ? this.state.subject.driver
            : 'line',
        ),
      );
    }

    return enqueued;
  }

  refusedFor(because: DispatchRefusal): Dispatch {
    if (this.status === 'refused') {
      return this;
    }

    const kind = DISPATCH_LIFECYCLE.next('refuse', this.status, () =>
      this.cannotBeRefused(),
    );

    if (this.state.ending) {
      throw this.cannotBeRefused();
    }

    const refused = this.with({ stage: { kind, because } });

    refused.recordRefusal(because);

    return refused;
  }

  // Its task or chat went on without it before its enqueueing was marked. Only an order that never became a run is withdrawn: a run that exists stays on the trail, whatever it did. Whether it was let go of or had simply ended is not known here; detached says so.
  noLongerHeld(runExists: boolean): Dispatch {
    return runExists ? this.enqueuedAsRun() : this.refusedFor('withdrawn');
  }

  private cannotBeRefused(): InvalidDispatchTransitionError {
    return new InvalidDispatchTransitionError(
      `Run ${this.id.value} is already ${this.state.ending ? 'ended' : 'enqueued'}. It cannot be refused.`,
    );
  }

  private recordRefusal(because: DispatchRefusal): void {
    const subject = this.state.subject;

    if (subject.kind !== 'trial') {
      this.record(
        new DispatchRefused(
          this.id,
          this.workspaceId,
          subject.kind === 'task' ? subject.taskId : null,
          subject.kind === 'chat' ? subject.chatId : null,
          because,
        ),
      );
    }
  }

  withToolsOnMarks(onMarks: readonly Tool[]): DispatchToolChange {
    if (this.state.subject.kind !== 'task') {
      return { dispatch: this, added: [], removed: [] };
    }

    const before = this.state.toolsOnMarks;
    const now = distinct(onMarks).filter(
      (each) => !this.state.configuredAs?.lists(each),
    );
    const added = now.filter(
      (each) => !before.some((tool) => tool.equals(each)),
    );
    const removed = before.filter(
      (each) => !now.some((tool) => tool.equals(each)),
    );

    return added.length === 0 && removed.length === 0
      ? { dispatch: this, added, removed }
      : { dispatch: this.with({ toolsOnMarks: now }), added, removed };
  }

  detached(at: Date): Dispatch {
    if (this.state.detachedAt) {
      return this;
    }

    return this.with({ detachedAt: at }).supersededIfDue();
  }

  ended(ending: DispatchEnding, runHandsOver: boolean): Dispatch {
    if (this.state.ending) {
      return this;
    }

    const subject = this.state.subject;
    const ended = this.with({ ending });

    if (subject.kind !== 'trial') {
      const driver = subject.kind === 'task' ? subject.driver : 'line';

      ended.record(
        new DispatchEnded(
          this.id,
          this.workspaceId,
          taskOfDispatch(subject),
          stationOfDispatch(subject),
          ending,
          driver,
          handsOverOnEnd(driver, runHandsOver),
        ),
      );
    }

    return ended.supersededIfDue();
  }

  private supersededIfDue(): Dispatch {
    const subject = this.state.subject;

    if (
      this.state.superseded ||
      this.state.stage.kind === 'refused' ||
      subject.kind !== 'task' ||
      !this.state.detachedAt ||
      !this.state.ending?.failed
    ) {
      return this;
    }

    const superseded = this.with({ superseded: true });

    superseded.record(
      new DispatchSuperseded(
        this.id,
        this.workspaceId,
        subject.taskId,
        later(this.state.detachedAt, this.state.ending.endedAt),
      ),
    );

    return superseded;
  }

  private with(part: Partial<DispatchState>): Dispatch {
    const next = new Dispatch({ ...this.state, ...part });

    next.inheritEvents(this);

    return next;
  }
}
