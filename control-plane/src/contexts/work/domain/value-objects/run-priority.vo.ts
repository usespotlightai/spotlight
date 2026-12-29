import { InvalidRunPriorityError } from '@work/domain/exceptions/invalid-run-priority.error';

export class RunPriority {
  private constructor(readonly value: number) {}

  static readonly normal = new RunPriority(0);

  static readonly chat = new RunPriority(1_000);

  // An agent answers what a task asked it. A task is on hold until it is answered, so it goes before every station.
  static readonly question = new RunPriority(500);

  // An agent that woke up by itself, or renews its session. Nobody waits for it.
  static readonly unattended = new RunPriority(0);

  static readonly trial = new RunPriority(-1);

  // By who waits for it: a person goes before a question.
  static forChat(run: {
    readonly waitedForByAPerson: boolean;
    readonly waitedForByAQuestion: boolean;
  }): RunPriority {
    if (run.waitedForByAPerson) {
      return RunPriority.chat;
    }

    return run.waitedForByAQuestion
      ? RunPriority.question
      : RunPriority.unattended;
  }

  // The nearer its station is to the end of the line, the sooner, but never before a question.
  static forTask(depth: number): RunPriority {
    return RunPriority.of(Math.min(depth, RunPriority.question.value - 1));
  }

  static of(value: number): RunPriority {
    if (!Number.isInteger(value)) {
      throw new InvalidRunPriorityError(`must be a whole number, not ${value}`);
    }

    return new RunPriority(value);
  }

  isHigherThan(other: RunPriority): boolean {
    return this.value > other.value;
  }

  equals(other: RunPriority): boolean {
    return this.value === other.value;
  }
}
