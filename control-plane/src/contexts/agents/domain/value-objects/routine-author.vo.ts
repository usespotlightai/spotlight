export const ROUTINE_AUTHORS = ['agent', 'person', 'terraform'] as const;

type AuthorKind = (typeof ROUTINE_AUTHORS)[number];

/** Who planned a routine. The id is the run of the agent or the person, and null for Terraform. */
export class RoutineAuthor {
  private constructor(
    readonly kind: AuthorKind,
    readonly id: string | null,
  ) {}

  static of({
    kind,
    id,
  }: {
    kind: AuthorKind;
    id: string | null;
  }): RoutineAuthor {
    return new RoutineAuthor(kind, id);
  }

  static get terraform(): RoutineAuthor {
    return new RoutineAuthor('terraform', null);
  }

  equals(other: RoutineAuthor): boolean {
    return (
      other instanceof RoutineAuthor &&
      this.kind === other.kind &&
      this.id === other.id
    );
  }
}
