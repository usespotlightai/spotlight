import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const PROPOSALS_PER_COMPLETED_TASK = 2;

// 'external' for a run that has text from outside the team to go by: text that woke it, or text that the main chat had read
// when the thread of a question opened, so its session does not hold that text itself. Both limit the run alike.
export type WakeUpTrust = 'internal' | 'external';

type WakeUpCauseKind =
  | 'task-tagged'
  | 'goal-decided'
  | 'task-asked'
  | 'view-asked'
  | 'task-ended'
  | 'team-task-ended'
  | 'routine'
  | 'follow-up'
  | 'resumed';

export interface WakeUpCause {
  // Names the occurrence. Absent on messages stored before it was kept.
  readonly key?: string;
  readonly kind: WakeUpCauseKind;
  readonly subject: string;
  readonly instruction: string | null;
  // It was due while the agent could not start work.
  readonly late: boolean;
  // What happened outside. Its text can come from anybody.
  readonly happened: {
    readonly event: string;
    readonly facts: Readonly<Record<string, string>>;
    // The open tasks of the team that it is about. Absent on those stored before it was kept.
    readonly tasks?: readonly string[];
  } | null;
}

/** Whether people waited for its answer. Nobody waits for a view. */
export const answersAQuestion = (
  causes: readonly Pick<WakeUpCause, 'kind'>[],
): boolean => causes.some(({ kind }) => kind === 'task-asked');

// Why an agent woke up by itself, as its chat keeps it.
export class ChatWakeUp {
  private constructor(
    // The id the agents context knows it by.
    readonly reference: string,
    readonly trust: WakeUpTrust,
    readonly causes: readonly WakeUpCause[],
    // What it checked, when it had nothing to report. Empty when it did not say. Null when it spoke, or still works.
    readonly quiet: string | null,
    // Spotlight ended it, because the agent did not answer in time.
    readonly tookTooLong: boolean,
    // Text from outside can have led to the task that asks. So its thread is limited, but may answer that task.
    readonly onlyAnswers: boolean,
    // Text from outside can have led to the task that asks. Also set where the thread may not even answer, as the main chat had read such
    // text too.
    readonly taskFromOutside: boolean,
  ) {}

  static of(input: {
    reference: string;
    trust: WakeUpTrust;
    causes: readonly WakeUpCause[];
    quiet?: string | null;
    // Absent on messages stored before it was kept.
    tookTooLong?: boolean;
    onlyAnswers?: boolean;
    taskFromOutside?: boolean;
  }): ChatWakeUp {
    if (!nonEmpty(input.reference) || input.causes.length === 0) {
      throw new InconsistentStateError('chat wake-up', 'has no cause');
    }

    const wakeUp = new ChatWakeUp(
      input.reference,
      input.trust,
      input.causes,
      input.quiet ?? null,
      input.tookTooLong ?? false,
      input.onlyAnswers ?? false,
      input.taskFromOutside ?? input.onlyAnswers ?? false,
    );

    if (
      (wakeUp.onlyAnswers || wakeUp.taskFromOutside) &&
      !(
        wakeUp.fromOutside &&
        (wakeUp.answersAQuestion || wakeUp.givesAView) &&
        wakeUp.causes.length === 1
      )
    ) {
      throw new InconsistentStateError(
        'chat wake-up',
        'is for a task that text from outside led to, but not for one question of it',
      );
    }

    return wakeUp;
  }

  get subject(): string {
    return this.causes.map((each) => each.subject).join(', ');
  }

  /**
   * The causes that the team or the agent planned. Only these can ask to always
   * hear how it went: a task's title and question can hold text from anybody.
   */
  get plans(): readonly WakeUpCause[] {
    return this.causes.filter(
      ({ kind }) => kind === 'routine' || kind === 'follow-up',
    );
  }

  /** The causes that are about a task. */
  get overTasks(): readonly WakeUpCause[] {
    return this.causes.filter(
      ({ kind }) =>
        kind === 'task-tagged' ||
        kind === 'task-asked' ||
        kind === 'view-asked' ||
        kind === 'task-ended' ||
        kind === 'team-task-ended',
    );
  }

  // A person of the team tagged the agent on a task or decided on its goal, and waits for it. Text from outside puts nobody first.
  get answersAPerson(): boolean {
    return (
      !this.fromOutside &&
      this.causes.some(
        ({ kind }) => kind === 'task-tagged' || kind === 'goal-decided',
      )
    );
  }

  // A task asked it something, and is on hold until it is answered.
  get answersAQuestion(): boolean {
    return answersAQuestion(this.causes);
  }

  // People decide on something of a task, and it says what it thinks of that. Nobody waits for it.
  get givesAView(): boolean {
    return this.causes.some(({ kind }) => kind === 'view-asked');
  }

  /** It looks what completed tasks left behind, and has nothing else to do. */
  get onlyLooksBack(): boolean {
    return this.causes.every(({ kind }) => kind === 'team-task-ended');
  }

  /** How many tasks a run that only looks back may propose. */
  get proposalsAtMost(): number {
    return this.causes.length * PROPOSALS_PER_COMPLETED_TASK;
  }

  get isQuiet(): boolean {
    return this.quiet !== null;
  }

  get fromOutside(): boolean {
    return this.trust === 'external';
  }

  staysQuiet(checked: string): ChatWakeUp {
    return new ChatWakeUp(
      this.reference,
      this.trust,
      this.causes,
      checked.trim(),
      this.tookTooLong,
      this.onlyAnswers,
      this.taskFromOutside,
    );
  }

  endedLate(): ChatWakeUp {
    return new ChatWakeUp(
      this.reference,
      this.trust,
      this.causes,
      null,
      true,
      this.onlyAnswers,
      this.taskFromOutside,
    );
  }

  equals(other: ChatWakeUp): boolean {
    return this.reference === other.reference;
  }
}
