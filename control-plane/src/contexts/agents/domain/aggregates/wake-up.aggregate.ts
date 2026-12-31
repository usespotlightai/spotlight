import { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { WakeUpEnded } from '@agents/domain/events/wake-up-ended.event';
import { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import { WakeUpRefused } from '@agents/domain/events/wake-up-refused.event';
import {
  WakeUpRequested,
  type WokenAgent,
} from '@agents/domain/events/wake-up-requested.event';
import { WAKE_UP_LIFECYCLE } from '@agents/domain/lifecycles/wake-up.lifecycle';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import {
  OTHER_LANE,
  type WakeUpLane,
} from '@agents/domain/value-objects/wake-up-lane';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type {
  WakeUpCancellation,
  WakeUpRefusal,
  WakeUpResult,
  WakeUpState,
} from '@agents/domain/value-objects/wake-up-state';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

interface Props {
  readonly id: WakeUpId;
  readonly agent: WokenAgent;
  readonly place: WakeUpPlace;
  readonly causes: readonly WakeUpCause[];
  readonly state: WakeUpState;
  // Null until it is let go. Once it is over, the lane is free again.
  readonly lane: WakeUpLane | null;
  // Its newest run. Work replaces one that a person's message overtook.
  readonly runId: RunId | null;
  readonly outcome: WakeUpResult | null;
  readonly requestedAt: Date;
  // When it was admitted, or its newest run was started.
  readonly movedAt: Date;
  readonly closedAt: Date | null;
  readonly version: number;
}

/** One time that an agent starts something by itself, for one or more causes in the same queue. */
export class WakeUp extends EventRecorder {
  private constructor(
    private readonly props: Props,
    readonly isDeleted = false,
  ) {
    super();
  }

  static request(input: {
    id: WakeUpId;
    agent: WokenAgent;
    place: WakeUpPlace;
    cause: WakeUpCause;
    at: Date;
  }): WakeUp {
    const requested = new WakeUp({
      id: input.id,
      agent: input.agent,
      place: input.place,
      causes: [input.cause],
      state: 'waiting',
      lane: null,
      runId: null,
      outcome: null,
      requestedAt: input.at,
      movedAt: input.at,
      closedAt: null,
      version: 0,
    });

    requested.record(new WakeUpRequested(input.id, input.agent, input.at));

    return requested;
  }

  static rehydrate(props: Props): WakeUp {
    const ended = props.state === 'ended';

    if (ended !== (props.outcome !== null)) {
      throw new InconsistentStateError(
        'wake-up',
        'has an outcome before it ended, or none after',
      );
    }

    return new WakeUp(props);
  }

  /** What waits in the same queue wakes the agent as one. */
  static queueFor(place: WakeUpPlace, cause: WakeUpCause): string {
    return cause.isLookBack ? `${place.key}:look-back` : place.key;
  }

  /** Adds a cause while it waits. The same occurrence counts once. */
  join(cause: WakeUpCause, at: Date): WakeUp {
    if (this.state !== 'waiting') {
      throw new InconsistentStateError(
        'wake-up',
        `cannot join while ${this.state}`,
      );
    }

    if (WakeUp.queueFor(this.place, cause) !== this.queue) {
      throw new InconsistentStateError(
        'wake-up',
        'cannot look back in the same run as other work',
      );
    }

    if (this.causes.some((each) => each.key === cause.key)) {
      return this;
    }

    const joined = this.with({ causes: [...this.causes, cause] });

    // Less holds it back than before, or nothing, so somebody must look at it again.
    if (
      (cause.isByPerson && !this.isAnswer) ||
      (cause.isQuestion && !this.hasQuestion)
    ) {
      joined.record(new WakeUpRequested(this.id, this.agent, at));
    }

    return joined;
  }

  admit(lane: WakeUpLane, at: Date): WakeUp {
    if (lane !== OTHER_LANE && !this.hasQuestion) {
      throw new InconsistentStateError(
        'wake-up',
        'cannot take the lane of a question without one',
      );
    }

    const admitted = this.with({
      lane,
      state: WAKE_UP_LIFECYCLE.next('admit', this.state),
      movedAt: at,
    });

    admitted.record(
      new WakeUpAdmitted(this.id, this.agent, this.place, this.causes, at),
    );

    return admitted;
  }

  refuse(because: WakeUpRefusal, at: Date): WakeUp {
    const refused = this.with({
      state: WAKE_UP_LIFECYCLE.next('refuse', this.state),
      closedAt: at,
    });

    refused.record(
      new WakeUpRefused(
        this.id,
        this.agent,
        this.place,
        this.causes,
        because,
        at,
      ),
    );

    return refused;
  }

  /** Before its run is enqueued. A newer run takes the place of one that a person overtook, also when that one had begun. */
  start(runId: RunId, at: Date): WakeUp {
    const state = WAKE_UP_LIFECYCLE.next('start', this.state);

    return this.runId?.equals(runId)
      ? this
      : this.with({ state, runId, movedAt: at });
  }

  end(outcome: WakeUpResult, at: Date): WakeUp {
    if (!WAKE_UP_LIFECYCLE.can('end', this.state)) {
      return this;
    }

    const ended = this.with({
      state: WAKE_UP_LIFECYCLE.next('end', this.state),
      outcome,
      closedAt: at,
    });

    ended.record(
      new WakeUpEnded(
        this.id,
        this.agent,
        this.place,
        this.causes,
        outcome,
        at,
      ),
    );

    return ended;
  }

  /** Gives up on it. Began: a run worked on it, as far as anybody knows, so nothing does its work again. */
  lapse({ began, at }: { began: boolean; at: Date }): WakeUp {
    if (!WAKE_UP_LIFECYCLE.can('lapse', this.state)) {
      return this;
    }

    const lapsed = this.with({
      state: WAKE_UP_LIFECYCLE.next('lapse', this.state),
      closedAt: at,
    });

    lapsed.record(
      new WakeUpLapsed(this.id, this.agent, this.place, this.causes, began, at),
    );

    return lapsed;
  }

  cancel(because: WakeUpCancellation, at: Date): WakeUp {
    if (!WAKE_UP_LIFECYCLE.can('cancel', this.state)) {
      return this;
    }

    const cancelled = this.with({
      state: WAKE_UP_LIFECYCLE.next('cancel', this.state),
      closedAt: at,
    });

    cancelled.record(
      new WakeUpCancelled(
        this.id,
        this.agent,
        this.place,
        this.causes,
        because,
        at,
      ),
    );

    return cancelled;
  }

  /**
   * The agent need not answer that question any more, so it does not wake up for it. Without another cause it is cancelled
   * and deleted, so that the same question can wake the agent again. Once it has a run, that run goes on.
   */
  questionClosed(key: string, at: Date): WakeUp {
    const closed = this.causes.find(
      (each) => each.canBeClosed && each.key === key,
    );

    if (!closed || this.runId || this.isClosed) {
      return this;
    }

    const causes = this.causes.filter((each) => each !== closed);

    if (causes.length === 0) {
      return this.cancel('question-closed', at).delete();
    }

    const left = this.with({ causes });

    // What holds it back can be different now, so somebody must look at it again. One that was let go keeps its lane, so for
    // a moment two other things can be worked on, within the four.
    if (this.state === 'waiting' && !left.hasQuestion) {
      left.record(new WakeUpRequested(this.id, this.agent, at));
    }

    return left;
  }

  /** Nobody needs it any more. Whoever waits for an open one hears of it when it is cancelled first. */
  delete(): WakeUp {
    const gone = new WakeUp(this.props, true);

    gone.inheritEvents(this);

    return gone;
  }

  get id(): WakeUpId {
    return this.props.id;
  }

  get agent(): WokenAgent {
    return this.props.agent;
  }

  get place(): WakeUpPlace {
    return this.props.place;
  }

  get causes(): readonly WakeUpCause[] {
    return this.props.causes;
  }

  get queue(): string {
    return WakeUp.queueFor(this.place, this.causes[0]);
  }

  /** A person waits for it, so neither a pause nor the ceiling holds it back. */
  get isAnswer(): boolean {
    return this.causes.some((each) => each.isByPerson);
  }

  /** It only looks what completed tasks left behind. */
  get isLookBack(): boolean {
    return this.causes[0].isLookBack;
  }

  /** A task waits for it. What shares the wake-up with the question goes with it. */
  get hasQuestion(): boolean {
    return this.causes.some((each) => each.isQuestion);
  }

  /** Neither a person nor a task waits for it. */
  get isOwnWork(): boolean {
    return this.causes.every((each) => each.isOwnWork);
  }

  /** Nothing but tasks that people can go on with alone woke the agent, so it ends when it takes too long. */
  get isLimitedInTime(): boolean {
    return this.causes.every((each) => each.isQuestion || each.isView);
  }

  /** Nobody waits for it. */
  get onlyGivesViews(): boolean {
    return this.causes.every((each) => each.isView);
  }

  /**
   * It was cancelled because it took too long. Whoever asks has a chat that holds it. One cancelled as its conversation or
   * its agent is gone never got into a chat, or is deleted.
   */
  get endedLate(): boolean {
    return this.state === 'cancelled' && this.isLimitedInTime;
  }

  /** Something else woke the agent too, so its cost counts against the ceiling. */
  get isCharged(): boolean {
    return !this.causes.every((each) => each.isByPerson);
  }

  get state(): WakeUpState {
    return this.props.state;
  }

  get lane(): WakeUpLane | null {
    return this.props.lane;
  }

  get runId(): RunId | null {
    return this.props.runId;
  }

  get outcome(): WakeUpResult | null {
    return this.props.outcome;
  }

  get requestedAt(): Date {
    return this.props.requestedAt;
  }

  get movedAt(): Date {
    return this.props.movedAt;
  }

  get closedAt(): Date | null {
    return this.props.closedAt;
  }

  get version(): number {
    return this.props.version;
  }

  get isNew(): boolean {
    return this.props.version === 0;
  }

  /** It is over for good. No run may begin for it any more. */
  get isClosed(): boolean {
    return WAKE_UP_LIFECYCLE.isTerminal(this.state);
  }

  private with(change: Partial<Props>): WakeUp {
    const next = new WakeUp({ ...this.props, ...change });

    next.inheritEvents(this);

    return next;
  }
}
