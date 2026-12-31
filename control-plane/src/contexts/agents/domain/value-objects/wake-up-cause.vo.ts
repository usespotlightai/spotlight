import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { sameJson } from '@shared-kernel/domain/json-value';

export const WAKE_UP_CAUSES = [
  'task-tagged',
  'goal-decided',
  'task-asked',
  'view-asked',
  'task-ended',
  'team-task-ended',
  'routine',
  'follow-up',
  'resumed',
] as const;

export type CauseKind = (typeof WAKE_UP_CAUSES)[number];

/** What happened outside, for a routine that waits for an event. */
export interface OutsideEvent {
  readonly event: string;
  readonly facts: Readonly<Record<string, string>>;
  // The open tasks of the team that it is about. Absent on those stored before it was kept.
  readonly tasks?: readonly string[];
}

/** One thing that wakes an agent. Its key names the occurrence, so the same one wakes the agent only once. */
export class WakeUpCause {
  private constructor(
    readonly kind: CauseKind,
    readonly key: string,
    readonly subject: string,
    readonly instruction: string | null,
    readonly late: boolean,
    readonly routine: RoutineId | null,
    readonly happened: OutsideEvent | null,
  ) {}

  static of(cause: {
    kind: CauseKind;
    key: string;
    subject: string;
    instruction: string | null;
    late?: boolean;
    routine?: RoutineId | null;
    happened?: OutsideEvent | null;
  }): WakeUpCause {
    return new WakeUpCause(
      cause.kind,
      cause.key,
      cause.subject,
      cause.instruction,
      cause.late ?? false,
      cause.routine ?? null,
      cause.happened ?? null,
    );
  }

  /** A person asked for it, so it is no work that the agent starts by itself. */
  get isByPerson(): boolean {
    return this.kind === 'task-tagged' || this.kind === 'goal-decided';
  }

  /** Its run may only read and propose, so it shares no run with work that may do more. */
  get isLookBack(): boolean {
    return this.kind === 'team-task-ended';
  }

  /** A task waits for an answer. Its people get the question when the agent takes too long. */
  get isQuestion(): boolean {
    return this.kind === 'task-asked';
  }

  /** People decide on something of a task, and it says what it thinks of it. */
  get isView(): boolean {
    return this.kind === 'view-asked';
  }

  /** The task can stop to need it before the agent wakes up. */
  get canBeClosed(): boolean {
    return this.isQuestion || this.isView;
  }

  /** Nobody waits for it, so it rests once the agent is close to its ceiling. */
  get isOwnWork(): boolean {
    return !this.isByPerson && !this.isQuestion;
  }

  equals(other: WakeUpCause): boolean {
    return (
      other instanceof WakeUpCause &&
      this.kind === other.kind &&
      this.key === other.key &&
      this.subject === other.subject &&
      this.instruction === other.instruction &&
      this.late === other.late &&
      this.routine?.value === other.routine?.value &&
      this.happened?.event === other.happened?.event &&
      sameJson({ ...this.happened?.facts }, { ...other.happened?.facts }) &&
      sameJson(
        [...(this.happened?.tasks ?? [])],
        [...(other.happened?.tasks ?? [])],
      )
    );
  }
}
