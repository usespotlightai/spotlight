import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { isSlug } from '@shared-kernel/domain/value-objects/identifier-shapes';

const SEPARATOR = '/';

const notAKey = (raw: string): InvalidMemoryError =>
  new InvalidMemoryError(
    `is named by its key: its file name, after its line and station when it has them, as in delivery/implementation/uploads-retry; ${raw} is not one`,
  );

export class MemoryKey {
  private readonly kind = 'memory-key';

  private constructor(
    readonly line: string | null,
    readonly station: string | null,
    readonly name: MemoryName,
  ) {}

  static of(input: {
    line: string | null;
    station: string | null;
    name: MemoryName;
  }): MemoryKey {
    const { line, station } = input;

    if (
      (line !== null && !isSlug(line)) ||
      (station !== null && (line === null || !isSlug(station)))
    ) {
      throw notAKey(
        [line, station, input.name.value].filter(Boolean).join(SEPARATOR),
      );
    }

    return new MemoryKey(line, station, input.name);
  }

  static parse(raw: string): MemoryKey {
    const parts = raw.trim().split(SEPARATOR);
    const name = parts[parts.length - 1] ?? '';

    if (parts.length > 3 || !MemoryName.isName(name)) {
      throw notAKey(raw);
    }

    return MemoryKey.of({
      line: parts.length > 1 ? (parts[0] ?? null) : null,
      station: parts.length > 2 ? (parts[1] ?? null) : null,
      name: MemoryName.of(name),
    });
  }

  static isKey(raw: string): boolean {
    try {
      MemoryKey.parse(raw);
      return true;
    } catch (error) {
      if (error instanceof InvalidMemoryError) {
        return false;
      }
      throw error;
    }
  }

  get value(): string {
    return [this.line, this.station, this.name.value]
      .filter((each) => each !== null)
      .join(SEPARATOR);
  }

  equals(other: MemoryKey): boolean {
    return other instanceof MemoryKey && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
