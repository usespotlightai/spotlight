import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class ArtifactId {
  private readonly kind = 'artifact';

  private constructor(readonly value: string) {}

  static of(value: string): ArtifactId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('artifact');
    }

    return new ArtifactId(value);
  }

  equals(other: ArtifactId): boolean {
    return other instanceof ArtifactId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
