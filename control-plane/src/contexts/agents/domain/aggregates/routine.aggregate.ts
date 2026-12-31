import { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import { RoutineCancelled } from '@agents/domain/events/routine-cancelled.event';
import { RoutineChanged } from '@agents/domain/events/routine-changed.event';
import { RoutineIdle } from '@agents/domain/events/routine-idle.event';
import { RoutinePaused } from '@agents/domain/events/routine-paused.event';
import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import { RoutineManagedInTerraformError } from '@agents/domain/exceptions/routine-managed-in-terraform.error';
import { ROUTINE_LIFECYCLE } from '@agents/domain/lifecycles/routine.lifecycle';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import type { EndedTurn } from '@agents/domain/value-objects/ended-turn.vo';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import type { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import type { RoutineState } from '@agents/domain/value-objects/routine-state';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import {
  type RoutinePlace,
  WakeUpPlace,
} from '@agents/domain/value-objects/wake-up-place.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const FAILURES_UNTIL_PAUSED = 3;

const IDLE_TURNS_UNTIL_ASKED = 10;

// How often a follow-up looks again while its agent starts nothing by itself.
const HELD_FOR_MS = 60_000;

const LATE_AFTER_MS = 10 * 60_000;

interface Props {
  readonly id: RoutineId;
  readonly agent: WokenAgent;
  readonly by: RoutineAuthor;
  // Its key in Terraform. Null for one that was planned here.
  readonly key: string | null;
  // The version of the agent that declared it. Null for one that was planned here.
  readonly declaredIn: number | null;
  readonly task: RoutineTask;
  readonly schedule: RoutineSchedule;
  readonly place: RoutinePlace;
  readonly state: RoutineState;
  readonly nextDueAt: Date | null;
  readonly turns: number;
  readonly failures: number;
  readonly idleTurns: number;
  // The last wake-up whose end it counted. Only those that came after it are still to count.
  readonly countedWakeUp: WakeUpId | null;
  readonly createdAt: Date;
  readonly version: number;
}

const FRESH = {
  failures: 0,
  idleTurns: 0,
} as const;

/** Something an agent does at a time, again and again, or each time something happens outside. */
export class Routine extends EventRecorder {
  private constructor(
    private readonly props: Props,
    readonly isDeleted = false,
  ) {
    super();
  }

  static plan(input: {
    id: RoutineId;
    agent: WokenAgent;
    by: RoutineAuthor;
    task: RoutineTask;
    schedule: RoutineSchedule;
    place: RoutinePlace;
    at: Date;
    calendar: RoutineCalendar;
  }): Routine {
    return Routine.new(input, null, null);
  }

  /** One that Terraform declares on the agent. One that waits for an event answers in a thread of its own. */
  static declare(input: {
    id: RoutineId;
    agent: WokenAgent;
    definition: RoutineDefinition;
    version: number;
    at: Date;
    calendar: RoutineCalendar;
  }): Routine {
    const { definition } = input;

    return Routine.new(
      {
        ...input,
        by: RoutineAuthor.terraform,
        task: Routine.declaredTask(definition),
        schedule: RoutineSchedule.declared(definition.trigger),
        place:
          definition.trigger.value.kind === 'event'
            ? WakeUpPlace.outside(input.id.value)
            : WakeUpPlace.main,
      },
      definition.key,
      input.version,
    );
  }

  static rehydrate(props: Props): Routine {
    if ((props.key === null) !== (props.declaredIn === null)) {
      throw new InconsistentStateError(
        'routine',
        'has a key without the version that declared it, or the other way around',
      );
    }

    return new Routine(props);
  }

  private static declaredTask({
    key,
    instruction,
  }: RoutineDefinition): RoutineTask {
    return RoutineTask.of({ title: RoutineTask.titled(key), instruction });
  }

  private static new(
    input: Pick<
      Props,
      'id' | 'agent' | 'by' | 'task' | 'schedule' | 'place'
    > & { at: Date; calendar: RoutineCalendar },
    key: string | null,
    declaredIn: number | null,
  ): Routine {
    const planned = new Routine({
      ...FRESH,
      state: 'active',
      id: input.id,
      agent: input.agent,
      by: input.by,
      key,
      declaredIn,
      task: input.task,
      schedule: input.schedule,
      place: input.place,
      nextDueAt: input.schedule.firstDueAt(input.at, input.calendar),
      turns: 0,
      countedWakeUp: null,
      createdAt: input.at,
      version: 0,
    });

    planned.recordChange(input.at);

    return planned;
  }

  change(
    changes: { task?: RoutineTask; schedule?: RoutineSchedule },
    at: Date,
    calendar: RoutineCalendar,
  ): Routine {
    if (this.isDeclared) {
      throw new RoutineManagedInTerraformError(this.task.title);
    }

    return this.redefined({ ...this.props, ...changes }, at, calendar);
  }

  /** Takes over a newer declaration. An older one, told late, changes nothing. One that says the same only counts. */
  redeclare(
    definition: RoutineDefinition,
    version: number,
    at: Date,
    calendar: RoutineCalendar,
  ): Routine {
    const task = Routine.declaredTask(definition);
    const schedule = RoutineSchedule.declared(definition.trigger);

    if (version <= (this.props.declaredIn ?? 0)) {
      return this;
    }

    return task.equals(this.task) && schedule.equals(this.schedule)
      ? this.with({ declaredIn: version })
      : this.redefined(
          {
            ...this.props,
            task,
            schedule,
            declaredIn: version,
            place:
              definition.trigger.value.kind === 'event'
                ? WakeUpPlace.outside(this.id.value)
                : WakeUpPlace.main,
          },
          at,
          calendar,
        );
  }

  cancel(by: RoutineAuthor, at: Date): Routine {
    if (this.isDeclared && by.kind !== 'terraform') {
      throw new RoutineManagedInTerraformError(this.task.title);
    }

    const gone = this.delete();

    gone.record(
      new RoutineCancelled(
        this.id,
        this.agent,
        this.place,
        this.task.title,
        by,
        at,
      ),
    );

    return gone;
  }

  /** Lets it go on after it paused itself. */
  resume(at: Date, calendar: RoutineCalendar): Routine {
    return this.state === 'paused'
      ? this.changed(
          {
            ...FRESH,
            state: ROUTINE_LIFECYCLE.next('resume', this.state),
            nextDueAt: this.schedule.firstDueAt(at, calendar),
          },
          at,
        )
      : this;
  }

  /**
   * Takes the turn that is due. While the agent may not start anything by itself, a repeating routine skips it, and a
   * follow-up keeps it until the agent may.
   */
  takeTurn(mayWake: boolean, now: Date, calendar: RoutineCalendar): Routine {
    const due = this.nextDueAt;

    if (this.state !== 'active' || !due || due.getTime() > now.getTime()) {
      return this;
    }

    if (!this.schedule.repeats && !mayWake) {
      return this.with({ nextDueAt: new Date(now.getTime() + HELD_FOR_MS) });
    }

    const nextDueAt = this.schedule.nextDueAt(due, now, calendar);

    if (!mayWake) {
      return this.with({ nextDueAt });
    }

    const turned = this.with({
      nextDueAt,
      turns: this.props.turns + 1,
      ...(!this.schedule.repeats && {
        state: ROUTINE_LIFECYCLE.next('finish', this.state),
      }),
    });

    turned.record(
      new RoutineCameDue(
        this.id,
        this.agent,
        this.place,
        this.task.title,
        this.causeOf(turned.props.turns, now),
        now,
      ),
    );

    return turned;
  }

  /**
   * No run began for the turn that this cause names. A follow-up takes it again, and a repeating routine goes on. Told
   * again after a later turn, it changes nothing.
   */
  loseTurn(cause: WakeUpCause, now: Date): Routine {
    return this.endedWith(cause)
      ? this.with({
          state: ROUTINE_LIFECYCLE.next('retry', this.state),
          nextDueAt: new Date(now.getTime() + HELD_FOR_MS),
        })
      : this;
  }

  /** Whether it is a follow-up that ended with the turn that this cause names, and did not get it back since. */
  endedWith(cause: WakeUpCause): boolean {
    return (
      this.state === 'finished' && cause.key === this.keyOfTurn(this.turns)
    );
  }

  /**
   * The conversation that its turn belongs to is gone. What was planned in a private chat goes with that chat, and
   * nobody has to hear of it. The team chat always comes back, so there the turn only counts as one that failed.
   */
  loseConversation(
    cause: WakeUpCause,
    ended: readonly EndedTurn[],
    at: Date,
  ): Routine {
    return this.place.kind === 'private'
      ? this.delete()
      : this.countTurns(ended, at).loseTurn(cause, at);
  }

  /**
   * Counts how the turns went that ended since the last one it counted, oldest first. It pauses after three failures, and
   * asks after ten turns with nothing to say. While it is paused, it passes them over.
   */
  countTurns(ended: readonly EndedTurn[], at: Date): Routine {
    return this.schedule.repeats
      ? ended.reduce<Routine>(
          (counted, turn) => counted.countOne(turn, at),
          this,
        )
      : this;
  }

  /** What wakes the agent when the event it waits for happens. */
  causeFor(
    happened: { event: string; facts: Readonly<Record<string, string>> },
    occurrence: string,
    // The open tasks of its team that the event is about.
    tasks: readonly TaskId[],
  ): WakeUpCause {
    return WakeUpCause.of({
      kind: 'routine',
      key: `routine:${this.id.value}:${occurrence}`,
      subject: this.task.title,
      instruction: this.task.instruction,
      routine: this.id,
      happened: {
        event: happened.event,
        facts: { ...happened.facts },
        tasks: tasks.map(({ value }) => value),
      },
    });
  }

  /** Whoever reads the conversation that it belongs to sees and changes it. Without a viewer: only the whole team. */
  isOpenTo(viewer: UserId | null): boolean {
    return this.place.isSeenBy(viewer);
  }

  /** Its agent or chat is gone, so nobody has to hear of it. */
  delete(): Routine {
    const gone = new Routine(this.props, true);

    gone.inheritEvents(this);

    return gone;
  }

  get id(): RoutineId {
    return this.props.id;
  }

  get agent(): WokenAgent {
    return this.props.agent;
  }

  get by(): RoutineAuthor {
    return this.props.by;
  }

  get key(): string | null {
    return this.props.key;
  }

  get declaredIn(): number | null {
    return this.props.declaredIn;
  }

  get task(): RoutineTask {
    return this.props.task;
  }

  get schedule(): RoutineSchedule {
    return this.props.schedule;
  }

  get place(): RoutinePlace {
    return this.props.place;
  }

  get state(): RoutineState {
    return this.props.state;
  }

  get nextDueAt(): Date | null {
    return this.props.nextDueAt;
  }

  get turns(): number {
    return this.props.turns;
  }

  get failures(): number {
    return this.props.failures;
  }

  get idleTurns(): number {
    return this.props.idleTurns;
  }

  get countedWakeUp(): WakeUpId | null {
    return this.props.countedWakeUp;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get version(): number {
    return this.props.version;
  }

  get isNew(): boolean {
    return this.props.version === 0;
  }

  get isDeclared(): boolean {
    return this.key !== null;
  }

  private countOne({ wakeUp, result }: EndedTurn, at: Date): Routine {
    if (this.state !== 'active') {
      return this.with({ countedWakeUp: wakeUp });
    }

    const failures = result === 'failed' ? this.props.failures + 1 : 0;
    const idleTurns = result === 'quiet' ? this.props.idleTurns + 1 : 0;
    const stops = failures >= FAILURES_UNTIL_PAUSED;
    const counted = this.with({
      countedWakeUp: wakeUp,
      failures,
      idleTurns,
      ...(stops && {
        state: ROUTINE_LIFECYCLE.next('pause', this.state),
        nextDueAt: null,
      }),
    });
    const about = [this.id, this.agent, this.place, this.task.title] as const;

    if (stops) {
      counted.record(new RoutinePaused(...about, at));
    }

    if (this.by.kind === 'agent' && idleTurns === IDLE_TURNS_UNTIL_ASKED) {
      counted.record(new RoutineIdle(...about, at));
    }

    return counted;
  }

  private keyOfTurn(turn: number): string {
    return `routine:${this.id.value}:${turn}`;
  }

  private causeOf(turn: number, now: Date): WakeUpCause {
    const { value } = this.schedule;

    return WakeUpCause.of({
      kind: value.kind === 'once' ? 'follow-up' : 'routine',
      key: this.keyOfTurn(turn),
      subject: this.task.title,
      instruction: this.task.instruction,
      routine: this.id,
      late:
        value.kind === 'once' &&
        now.getTime() - new Date(value.at).getTime() > LATE_AFTER_MS,
    });
  }

  private redefined(
    props: Props,
    at: Date,
    calendar: RoutineCalendar,
  ): Routine {
    return this.changed(
      {
        ...props,
        ...FRESH,
        state: ROUTINE_LIFECYCLE.next('redefine', this.state),
        nextDueAt: props.schedule.firstDueAt(at, calendar),
      },
      at,
    );
  }

  private changed(change: Partial<Props>, at: Date): Routine {
    const next = this.with(change);

    next.recordChange(at);

    return next;
  }

  private recordChange(at: Date): void {
    this.record(
      new RoutineChanged(this.id, this.agent, this.place, this.task.title, at),
    );
  }

  private with(change: Partial<Props>): Routine {
    if (this.isDeleted) {
      throw new InconsistentStateError('routine', 'was changed after it ended');
    }

    const next = new Routine({ ...this.props, ...change });

    next.inheritEvents(this);

    return next;
  }
}

/** How many of them were planned in the app. */
export const plannedAmong = (routines: readonly Routine[]): number =>
  routines.filter((each) => !each.isDeclared).length;
