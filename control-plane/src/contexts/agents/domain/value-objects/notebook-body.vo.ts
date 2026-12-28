import { InvalidNotebookError } from '@agents/domain/exceptions/invalid-notebook.error';

const MAX_LENGTH = 8_000;

/** What an agent wants to remember. */
export class NotebookBody {
  private readonly kind = 'notebook-body';

  private constructor(readonly value: string) {}

  static of(written: string): NotebookBody {
    if (written.length > MAX_LENGTH) {
      throw new InvalidNotebookError(
        `A notebook can have at most ${MAX_LENGTH} characters. This one has ${written.length}.`,
      );
    }

    return new NotebookBody(written);
  }

  equals(other: NotebookBody): boolean {
    return other instanceof NotebookBody && this.value === other.value;
  }
}
