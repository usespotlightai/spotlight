import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

const MAX_PATH = 500;

const NOISE = new Set(['repositories', 'workspace']);

const underOrAt = (folder: string, path: string): boolean =>
  folder === '' || path === folder || path.startsWith(`${folder}/`);

export class MemoryPath {
  private readonly kind = 'memory-path';

  private constructor(readonly value: string) {}

  static of(raw: string): MemoryPath {
    const parts = raw
      .trim()
      .replaceAll('\\', '/')
      .split('/')
      .filter((each) => each !== '' && each !== '.');
    const value = parts.join('/');

    if (!value || value.length > MAX_PATH || parts.includes('..')) {
      throw new InvalidMemoryError(
        `path must be at most ${MAX_PATH} characters`,
      );
    }

    return new MemoryPath(value);
  }

  covers(other: MemoryPath): boolean {
    return underOrAt(this.value, other.value);
  }

  /**
   * What an agent may have meant by this path in the repository, the path itself first: without a leading workspace,
   * repositories/<owner>/<name> or clone folder, without <owner>/<name> spliced in after its working directory, and
   * without a doubled leading folder. An empty reading is the whole repository.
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
    if (lead !== 0) {
      readings.push(lead < 0 ? '' : parts.slice(lead).join('/'));
    }

    for (let at = 1; at + 1 < lower.length; at += 1) {
      if (lower[at] === owner && lower[at + 1] === name) {
        readings.push(parts.slice(at + 2).join('/'));
      }
    }

    for (let size = 1; size * 2 <= parts.length; size += 1) {
      if (
        parts.slice(0, size).join('/') === parts.slice(size, size * 2).join('/')
      ) {
        readings.push(parts.slice(size).join('/'));
      }
    }

    return [...new Set(readings)];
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
