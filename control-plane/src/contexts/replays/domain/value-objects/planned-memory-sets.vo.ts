import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import { isSlug } from '@shared-kernel/domain/value-objects/identifier-shapes';

const FILE_NAME = /^[a-z0-9][a-z0-9_-]{0,99}$/;

const MAX_SETS = 256;

export interface PlannedMemorySetInput {
  readonly line?: string | null;
  readonly station?: string | null;
  readonly files: Readonly<Record<string, string>> | null;
  readonly removed?: boolean;
}

/** One scope of the team's memories as the plan leaves it: its files, or none when the plan removes its set. */
export interface PlannedMemorySet {
  readonly line: string | null;
  readonly station: string | null;
  readonly files: Readonly<Record<string, string>> | null;
}

const scopeOf = (set: PlannedMemorySet): string =>
  [set.line ?? '', set.station ?? ''].join('/');

const orderOf = (one: PlannedMemorySet, other: PlannedMemorySet): number =>
  (one.line ?? '').localeCompare(other.line ?? '') ||
  (one.station ?? '').localeCompare(other.station ?? '');

const setOf = (input: PlannedMemorySetInput): PlannedMemorySet => {
  const line = input.line ?? null;
  const station = input.station ?? null;
  const removed = input.removed ?? false;
  const address = [line, station].filter((each) => each !== null).join('/');
  const named =
    address === '' ? 'the team’s memory set' : `memory set ${address}`;

  if (
    (line !== null && !isSlug(line)) ||
    (station !== null && !isSlug(station))
  ) {
    throw new InvalidCandidateError(
      `must name the line and station of each memory set by their keys; ${address} is not one`,
    );
  }
  if (station !== null && line === null) {
    throw new InvalidCandidateError(
      `must name the line of ${named}, which names a station`,
    );
  }
  if (removed === (input.files !== null)) {
    throw new InvalidCandidateError(
      `must either remove ${named} or plan its files`,
    );
  }

  const names = Object.keys(input.files ?? {});
  const unnamed = names.find((each) => !FILE_NAME.test(each));

  if (unnamed !== undefined) {
    throw new InvalidCandidateError(
      `must name each file of ${named} as a memory set does, in lowercase letters, digits, - and _; ${unnamed} is not one`,
    );
  }

  return {
    line,
    station,
    files:
      input.files &&
      Object.fromEntries(
        [...names].sort().map((name) => [name, input.files?.[name] ?? '']),
      ),
  };
};

/** The memory sets a plan changes for the team, each replacing the memories of its scope in a candidate's runs. */
export class PlannedMemorySets {
  private constructor(readonly sets: readonly PlannedMemorySet[]) {}

  static none(): PlannedMemorySets {
    return new PlannedMemorySets([]);
  }

  static of(input: readonly PlannedMemorySetInput[]): PlannedMemorySets {
    if (input.length > MAX_SETS) {
      throw new InvalidCandidateError(
        `must change at most ${MAX_SETS} memory sets at once`,
      );
    }

    const sets = input.map(setOf).sort(orderOf);
    const scopes = new Set(sets.map(scopeOf));

    if (scopes.size !== sets.length) {
      throw new InvalidCandidateError('must change each memory set once');
    }

    return new PlannedMemorySets(sets);
  }

  get isEmpty(): boolean {
    return this.sets.length === 0;
  }

  get value(): readonly PlannedMemorySet[] {
    return this.sets;
  }
}
