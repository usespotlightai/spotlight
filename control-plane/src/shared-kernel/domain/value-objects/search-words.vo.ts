import { InvalidSearchWordsError } from '@shared-kernel/domain/exceptions/invalid-search-words.error';

const MAX_LENGTH = 200;

// What a person typed to find something: each word, in any case, must be in it.
export class SearchWords {
  private constructor(readonly words: readonly string[]) {}

  static of(raw: string): SearchWords {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      throw new InvalidSearchWordsError('must not be empty');
    }
    if (trimmed.length > MAX_LENGTH) {
      throw new InvalidSearchWordsError(
        `must be at most ${MAX_LENGTH} characters`,
      );
    }

    return new SearchWords([...new Set(trimmed.toLowerCase().split(/\s+/))]);
  }

  // Whether each word is in one of the texts, in any case.
  foundIn(...texts: readonly (string | null)[]): boolean {
    const known = texts.flatMap((text) =>
      text === null ? [] : [text.toLowerCase()],
    );

    return this.words.every((word) =>
      known.some((text) => text.includes(word)),
    );
  }
}
