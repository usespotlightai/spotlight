import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';

const MAX_CHARACTERS = 500;

export class RecallWords {
  private readonly kind = 'recall-words';

  private constructor(readonly value: string) {}

  static of(raw: string): RecallWords {
    const words = raw.trim();

    if (!words || words.length > MAX_CHARACTERS) {
      throw new InvalidMemoryError(
        `is recalled by at most ${MAX_CHARACTERS} characters of words it contains, or by its key, like api/review/migrations`,
      );
    }

    return new RecallWords(words);
  }

  equals(other: RecallWords): boolean {
    return other instanceof RecallWords && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
