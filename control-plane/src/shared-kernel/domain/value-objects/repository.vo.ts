import { InvalidRepositoryError } from '@shared-kernel/domain/exceptions/invalid-repository.error';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';
import { withoutEnding } from '@shared-kernel/domain/without-end';

const SEPARATOR = '/';
const MAX_LENGTH = 100;
const SHAPE = /^[A-Za-z0-9._-]+$/;
const CLONE_ENDING = '.git';

export const REPOSITORY_HOSTS = ['github'] as const;

export type RepositoryHost = (typeof REPOSITORY_HOSTS)[number];

const ADDRESSES: Record<RepositoryHost, string> = {
  github: 'https://github.com',
};

export class Repository {
  private constructor(
    readonly host: RepositoryHost,
    readonly owner: string,
    readonly name: string,
  ) {}

  /** Null for a text that names no repository. */
  static parsed(raw: string): Repository | null {
    try {
      return Repository.of(raw);
    } catch (error) {
      if (error instanceof InvalidRepositoryError) {
        return null;
      }
      throw error;
    }
  }

  static of(raw: string): Repository {
    const parts = withoutEnding(raw.trim(), CLONE_ENDING).split(SEPARATOR);

    if (parts.length !== 2) {
      throw new InvalidRepositoryError('must be named owner/name');
    }

    const [owner, name] = parts;

    for (const part of [owner, name]) {
      if (part.length === 0 || part.length > MAX_LENGTH) {
        throw new InvalidRepositoryError(
          `owner and name must each be at most ${MAX_LENGTH} characters`,
        );
      }
      if (!SHAPE.test(part) || part === '.' || part === '..') {
        throw new InvalidRepositoryError(
          'may only contain letters, numbers, dots, dashes and underscores',
        );
      }
    }

    return new Repository('github', owner, name);
  }

  get value(): string {
    return `${this.owner}${SEPARATOR}${this.name}`;
  }

  get url(): string {
    return `${ADDRESSES[this.host]}/${this.value}`;
  }

  equals(other: Repository): boolean {
    return (
      ADDRESSES[this.host] === ADDRESSES[other.host] &&
      sameRepositoryName(this.value, other.value)
    );
  }
}
