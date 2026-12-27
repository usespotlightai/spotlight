import { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { WakeUpEnded } from '@agents/domain/events/wake-up-ended.event';
import { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import { WakeUpRefused } from '@agents/domain/events/wake-up-refused.event';
import {
  WakeUpRequested,
  type WokenAgent,
} from '@agents/domain/events/wake-up-requested.event';
import { WakeUpNotAdmittedError } from '@agents/domain/exceptions/wake-up-not-admitted.error';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type {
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
  // Its newest run. Work replaces one that a person's message overtook.
  readonly runId: RunId | null;
  readonly outcome: WakeUpResult | null;
  readonly requestedAt: Date;
  // When it was admitted, or its newest run was started.
  readonly movedAt: Date;
  readonly closedAt: Date | null;
  readonly version: number;
}

/** One time that an agent starts something by itself, for one or more causes in the same place. */
export class WakeUp extends EventRecorder {
  private constructor(private readonly props: Props) {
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

  /** Adds a cause while it waits. The same occurrence counts once. */
  join(cause: WakeUpCause): WakeUp {
    this.assertState('waiting');

    return this.causes.some((each) => each.key === cause.key)
      ? this
      : this.with({ causes: [...this.causes, cause] });
  }

  admit(at: Date): WakeUp {
    this.assertState('waiting');

    const admitted = this.with({ state: 'admitted', movedAt: at });

    admitted.record(
      new WakeUpAdmitted(this.id, this.agent, this.place, this.causes, at),
    );

    return admitted;
  }

  refuse(because: WakeUpRefusal, at: Date): WakeUp {
    this.assertState('waiting');

    const refused = this.with({ state: 'refused', closedAt: at });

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

  /** Before its run is enqueued. A newer run takes the place of one that never began. */
  start(runId: RunId, at: Date): WakeUp {
    if (!this.isInFlight) {
      throw new WakeUpNotAdmittedError(this.state);
    }

    return this.runId?.equals(runId)
      ? this
      : this.with({ state: 'started', runId, movedAt: at });
  }

  end(outcome: WakeUpResult, at: Date): WakeUp {
    if (this.isClosed) {
      return this;
    }

    const ended = this.with({ state: 'ended', outcome, closedAt: at });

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

  lapse(at: Date): WakeUp {
    if (!this.isInFlight) {
      return this;
    }

    const lapsed = this.with({ state: 'lapsed', closedAt: at });

    lapsed.record(
      new WakeUpLapsed(this.id, this.agent, this.place, this.causes, at),
    );

    return lapsed;
  }

  cancel(at: Date): WakeUp {
    if (this.isClosed) {
      return this;
    }

    const cancelled = this.with({ state: 'cancelled', closedAt: at });

    cancelled.record(
      new WakeUpCancelled(this.id, this.agent, this.place, this.causes, at),
    );

    return cancelled;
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

  get state(): WakeUpState {
    return this.props.state;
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

  get isInFlight(): boolean {
    return this.state === 'admitted' || this.state === 'started';
  }

  get isClosed(): boolean {
    return this.state !== 'waiting' && !this.isInFlight;
  }

  private assertState(state: WakeUpState): void {
    if (this.state !== state) {
      throw new InconsistentStateError(
        'wake-up',
        `is ${this.state}, not ${state}`,
      );
    }
  }

  private with(change: Partial<Props>): WakeUp {
    const next = new WakeUp({ ...this.props, ...change });

    next.inheritEvents(this);

    return next;
  }
}
