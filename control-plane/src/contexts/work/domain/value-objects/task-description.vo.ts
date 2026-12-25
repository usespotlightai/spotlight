import { startOf } from '@shared-kernel/domain/cut';
import { InvalidTaskDescriptionError } from '@work/domain/exceptions/invalid-task-description.error';

const MAX_LENGTH = 20_000;

export class TaskDescription {
  private constructor(readonly value: string) {}

  static of(raw: string): TaskDescription {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      throw new InvalidTaskDescriptionError('must not be empty');
    }
    if (trimmed.length > MAX_LENGTH) {
      throw new InvalidTaskDescriptionError(
        `must be at most ${MAX_LENGTH} characters`,
      );
    }

    return new TaskDescription(trimmed);
  }

  static clamp(raw: string): TaskDescription {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      throw new InvalidTaskDescriptionError('must not be empty');
    }

    return new TaskDescription(startOf(trimmed, MAX_LENGTH).trimEnd());
  }

  /** What a task proposed for the rest of another says, where one pull request did only part of it. */
  static restOf(
    title: { readonly value: string },
    pullRequest: string,
  ): TaskDescription {
    return TaskDescription.clamp(
      `The rest of “${title.value}”, which ${pullRequest} did only part of.`,
    );
  }

  equals(other: TaskDescription): boolean {
    return this.value === other.value;
  }
}
