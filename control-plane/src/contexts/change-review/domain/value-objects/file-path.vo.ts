import { InvalidFilePathError } from '@change-review/domain/exceptions/invalid-file-path.error';

export class FilePath {
  private readonly kind = 'file-path';

  private constructor(readonly value: string) {}

  static of(raw: string): FilePath {
    const path = FilePath.parsed(raw);

    if (!path) {
      throw new InvalidFilePathError('must not be empty');
    }

    return path;
  }

  static parsed(raw: string): FilePath | null {
    const value = raw.trimEnd().replace(/^[\s/]+/, '');

    return value ? new FilePath(value) : null;
  }

  equals(other: FilePath): boolean {
    return other instanceof FilePath && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
