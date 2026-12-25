import { InvalidFilePathError } from '@change-review/domain/exceptions/invalid-file-path.error';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export class WorkingCopyPath {
  private constructor(readonly value: string) {}

  static of(raw: string): WorkingCopyPath {
    const path = WorkingCopyPath.parsed(raw);

    if (!path) {
      throw new InvalidFilePathError('must not be empty');
    }

    return path;
  }

  static parsed(raw: string): WorkingCopyPath | null {
    const value = raw.trimEnd().replace(/^[\s/]+/, '');

    return value ? new WorkingCopyPath(value) : null;
  }

  static inRepository(
    repository: Repository,
    relative: string,
  ): WorkingCopyPath {
    const parts = relative
      .trim()
      .split('/')
      .filter((part) => part !== '' && part !== '.');

    if (parts.length === 0 || parts.includes('..')) {
      throw new InvalidFilePathError(
        `must be inside the repository, not ${relative.trim() || 'nothing'}`,
      );
    }

    return new WorkingCopyPath([repository.name, ...parts].join('/'));
  }

  isWithin(repository: Repository): boolean {
    const [checkout, ...within] = this.value.split('/');

    return within.length > 0 && sameRepositoryName(checkout, repository.name);
  }

  withinRepository(repository: Repository): string {
    return this.isWithin(repository)
      ? this.value.split('/').slice(1).join('/')
      : this.value;
  }

  covers(path: string): boolean {
    return path === this.value || path.startsWith(`${this.value}/`);
  }

  equals(other: WorkingCopyPath): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
