import { InvalidArtifactError } from '@work/domain/exceptions/invalid-artifact.error';

export class ArtifactVersionNumber {
  private readonly kind = 'artifact-version-number';

  private constructor(readonly value: number) {}

  static of(value: number): ArtifactVersionNumber {
    if (!Number.isInteger(value) || value < 1) {
      throw new InvalidArtifactError(
        `version must be a whole number from 1, not ${value}`,
      );
    }

    return new ArtifactVersionNumber(value);
  }

  static first(): ArtifactVersionNumber {
    return new ArtifactVersionNumber(1);
  }

  get next(): ArtifactVersionNumber {
    return new ArtifactVersionNumber(this.value + 1);
  }

  equals(other: ArtifactVersionNumber): boolean {
    return other instanceof ArtifactVersionNumber && this.value === other.value;
  }
}
