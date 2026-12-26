import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

const MAX_PATH = 500;

const NOISE = new Set(['repositories', 'workspace']);

const underOrAt = (folder: string, path: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

export class MemoryPath {
  private readonly kind = 'memory-path';

  private constructor(readonly value: string) {}

  static of(raw: string): MemoryPath {
    const path = MemoryPath.parsed(raw);

    if (!path) {
      throw new InvalidMemoryError('path must name a file or a folder');
    }

    return path;
  }

  /** Null for a path that names nothing, as " " or " ./": the whole repository. */
  static parsed(raw: string): MemoryPath | null {
    const value = raw
      .replaceAll('\\', '/')
      .split('/')
      .filter((each) => !['', '.'].includes(each.trim()))
      .join('/')
      .trim();

    if (value.length > MAX_PATH || value.split('/').includes('..')) {
      throw new InvalidMemoryError(
        `path must be at most ${MAX_PATH} characters`,
      );
    }

    return value ? new MemoryPath(value) : null;
  }

  covers(other: MemoryPath): boolean {
    return underOrAt(this.value, other.value);
  }

  /**
   * What an agent may have meant by this path in the repository, the path itself first: without a leading workspace,
   * repositories/<owner>/<name> or clone folder, without <owner>/<name> or <name> spliced in after its working directory,
   * and without a doubled leading folder. A reading of no path at all is left out.
   */
  readingsIn(repository: Repository): readonly string[] {
    const parts = this.value.split('/');
    const lower = parts.map((each) => each.toLowerCase());
    const owner = repository.owner.toLowerCase();
    const name = repository.name.toLowerCase();
    const readings = [this.value];

    const lead = lower.findIndex(
      (each) => each !== owner && each !== name && !NOISE.has(each),
    );
    if (lead > 0) {
      readings.push(parts.slice(lead).join('/'));
    }

    for (let at = 1; at + 1 < lower.length; at += 1) {
      if (lower[at] === owner && lower[at + 1] === name) {
        readings.push(parts.slice(at + 2).join('/'));
      }
      if (
        lower[at] === name &&
        parts.slice(0, at).join('/') ===
          parts.slice(at + 1, at * 2 + 1).join('/')
      ) {
        readings.push(parts.slice(at + 1).join('/'));
      }
    }

    for (let size = 1; size * 2 <= parts.length; size += 1) {
      if (
        parts.slice(0, size).join('/') === parts.slice(size, size * 2).join('/')
      ) {
        readings.push(parts.slice(size).join('/'));
      }
    }

    return [...new Set(readings)].filter((each) => each !== '');
  }

  coversIn(repository: Repository, other: MemoryPath): boolean {
    return this.readingsIn(repository).some((each) =>
      underOrAt(each, other.value),
    );
  }

  equals(other: MemoryPath): boolean {
    return other instanceof MemoryPath && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
