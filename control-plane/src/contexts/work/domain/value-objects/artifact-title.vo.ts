import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidArtifactError } from '@work/domain/exceptions/invalid-artifact.error';

export const MAX_ARTIFACT_TITLE = 120;

const read = (raw: string): string => raw.replace(/\s+/gu, ' ').trim();

const tooLong = (title: string): boolean =>
  Array.from(title).length > MAX_ARTIFACT_TITLE;

// The name of an artifact in its chat. The same title in the same chat is the same artifact.
export class ArtifactTitle {
  private constructor(readonly value: string) {}

  static of(raw: string): ArtifactTitle {
    const title = read(raw);

    if (title.length === 0) {
      throw new InvalidArtifactError('needs a title');
    }

    if (tooLong(title)) {
      throw new InvalidArtifactError(
        `title can have ${MAX_ARTIFACT_TITLE} characters at most`,
      );
    }

    return new ArtifactTitle(title);
  }

  static rehydrate(stored: string): ArtifactTitle {
    if (stored.length === 0 || read(stored) !== stored || tooLong(stored)) {
      throw new InconsistentStateError(
        'artifact title',
        'breaks the rules it was made with',
      );
    }

    return new ArtifactTitle(stored);
  }

  equals(other: ArtifactTitle): boolean {
    return this.value === other.value;
  }
}
