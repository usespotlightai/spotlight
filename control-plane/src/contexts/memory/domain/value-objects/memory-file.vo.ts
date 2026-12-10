import { InvalidMemoryFileError } from '@memory/domain/exceptions/invalid-memory-file.error';
import type { MemoryBody } from '@memory/domain/value-objects/memory-body';
import type { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

const MAX_MEMORY_PATHS = 20;

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** One memory as its markdown file says it: the text as applied, byte for byte, and what it holds. */
export class MemoryFile {
  private constructor(
    readonly content: string,
    readonly digest: string,
    readonly body: MemoryBody,
    readonly repository: Repository | null,
    readonly paths: readonly MemoryPath[],
  ) {}

  static of(input: {
    content: string;
    digest: string;
    body: MemoryBody;
    repository: Repository | null;
    paths: readonly MemoryPath[];
  }): MemoryFile {
    const paths = input.paths.filter(
      (each, at, all) => all.findIndex((one) => one.equals(each)) === at,
    );

    if (!SHA256_HEX.test(input.digest)) {
      throw new InconsistentStateError(
        'memory file',
        'has a digest that is not a sha256 in hex',
      );
    }

    if (paths.length > 0 && !input.repository) {
      throw new InvalidMemoryFileError(
        'paths',
        'names the repository its paths are in',
      );
    }

    if (paths.length > MAX_MEMORY_PATHS) {
      throw new InvalidMemoryFileError(
        'paths',
        `is about at most ${MAX_MEMORY_PATHS} paths`,
      );
    }

    return new MemoryFile(
      input.content,
      input.digest,
      input.body,
      input.repository,
      paths,
    );
  }

  sameAs(other: MemoryFile): boolean {
    return this.digest === other.digest;
  }
}
