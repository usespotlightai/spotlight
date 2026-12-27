export const NOTEBOOK_AUTHORS = ['run', 'person'] as const;

type AuthorKind = (typeof NOTEBOOK_AUTHORS)[number];

/** Who wrote a revision: a run of the agent, or a person. */
export class NotebookAuthor {
  private constructor(
    readonly kind: AuthorKind,
    readonly id: string,
  ) {}

  static of({ kind, id }: { kind: AuthorKind; id: string }): NotebookAuthor {
    return new NotebookAuthor(kind, id);
  }

  equals(other: NotebookAuthor): boolean {
    return (
      other instanceof NotebookAuthor &&
      this.kind === other.kind &&
      this.id === other.id
    );
  }
}
