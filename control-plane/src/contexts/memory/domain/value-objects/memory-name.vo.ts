import { InvalidMemoryFileError } from '@memory/domain/exceptions/invalid-memory-file.error';

const NAME = /^[a-z0-9][a-z0-9_-]{0,99}$/;

export class MemoryName {
  private readonly kind = 'memory-name';

  private constructor(readonly value: string) {}

  static of(raw: string): MemoryName {
    if (!NAME.test(raw)) {
      throw new InvalidMemoryFileError(
        'name',
        'is named by up to 100 lowercase letters, digits, dashes and underscores, starting with a letter or digit, without .md',
      );
    }

    return new MemoryName(raw);
  }

  static isName(raw: string): boolean {
    return NAME.test(raw);
  }

  equals(other: MemoryName): boolean {
    return other instanceof MemoryName && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
