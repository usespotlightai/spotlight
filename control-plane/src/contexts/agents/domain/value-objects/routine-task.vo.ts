import { InvalidRoutineError } from '@agents/domain/exceptions/invalid-routine.error';

const LONGEST_TITLE = 80;

const LONGEST_INSTRUCTION = 4_000;

/** What an agent does each time a routine wakes it. */
export class RoutineTask {
  private readonly kind = 'routine-task';

  private constructor(
    readonly title: string,
    readonly instruction: string,
  ) {}

  static of(written: { title: string; instruction: string }): RoutineTask {
    const title = written.title.trim();

    if (!title || title.length > LONGEST_TITLE) {
      throw new InvalidRoutineError(
        `A routine needs a title of at most ${LONGEST_TITLE} characters.`,
      );
    }

    if (
      !written.instruction.trim() ||
      written.instruction.length > LONGEST_INSTRUCTION
    ) {
      throw new InvalidRoutineError(
        `A routine needs an instruction of at most ${LONGEST_INSTRUCTION} characters.`,
      );
    }

    return new RoutineTask(title, written.instruction);
  }

  // From its key in Terraform, as in shared-causes.
  static titled(key: string): string {
    const words = key.replaceAll('-', ' ');

    return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  }

  equals(other: RoutineTask): boolean {
    return (
      other instanceof RoutineTask &&
      this.title === other.title &&
      this.instruction === other.instruction
    );
  }
}
