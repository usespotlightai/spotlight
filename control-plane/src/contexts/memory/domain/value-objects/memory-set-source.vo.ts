import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import { InvalidRepositoryError } from '@shared-kernel/domain/exceptions/invalid-repository.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const LONGEST_PATH = 1_024;

const pathProblem = (path: string): string | null => {
  if (path.length === 0 || path.length > LONGEST_PATH) {
    return `must be 1 to ${LONGEST_PATH.toLocaleString('en-US')} characters`;
  }
  if (path.startsWith('/') || path.includes('\\') || path.endsWith('/')) {
    return 'must be a folder from the repository root with forward slashes and no slash at the end, as in memory/core/delivery';
  }

  return path
    .split('/')
    .some((each) => each === '' || each === '.' || each === '..')
    ? 'must not contain empty, . or .. parts'
    : null;
};

/** The folder of a repository whose markdown files a memory set sends. */
export class MemorySetSource {
  private constructor(
    readonly repository: Repository,
    readonly path: string,
  ) {}

  static of(input: { repository: string; path: string }): MemorySetSource {
    let repository: Repository;

    try {
      repository = Repository.of(input.repository);
    } catch (error) {
      if (error instanceof InvalidRepositoryError) {
        throw new InvalidMemorySetError(
          ['source', 'repository'],
          `must be a GitHub repository as owner/name, not ${input.repository}`,
        );
      }
      throw error;
    }

    const problem = pathProblem(input.path);

    if (nonEmpty(problem)) {
      throw new InvalidMemorySetError(['source', 'path'], problem);
    }

    return new MemorySetSource(repository, input.path);
  }

  fileOf(name: string): string {
    return `${this.path}/${name}.md`;
  }

  holds(path: string): boolean {
    return path.startsWith(`${this.path}/`);
  }

  equals(other: MemorySetSource): boolean {
    return this.repository.equals(other.repository) && this.path === other.path;
  }
}

/** A folder as one workspace sends it: every memory set there with this source shares its files. */
export interface SentFolder {
  readonly workspaceId: WorkspaceId;
  readonly source: MemorySetSource;
}
