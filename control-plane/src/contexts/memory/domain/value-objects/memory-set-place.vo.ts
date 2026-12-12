import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemoryScopeLevel } from '@memory/domain/value-objects/memory-scope-level';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { isSlug } from '@shared-kernel/domain/value-objects/identifier-shapes';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

/** A line of the team as a memory set names it: by key, with the keys of its stations. */
export interface LineLayout {
  readonly id: LineId;
  readonly key: string;
  readonly stations: readonly {
    readonly id: StationId;
    readonly key: string;
  }[];
}

export interface PlaceKeys {
  readonly line: string | null;
  readonly station: string | null;
}

/** Where a memory set applies: the whole team, a line, or a station of a line, by key and by the id it named at its last apply. */
export class MemorySetPlace {
  private constructor(
    readonly line: string | null,
    readonly station: string | null,
    readonly lineId: LineId | null,
    readonly stationId: StationId | null,
  ) {}

  static keys(input: PlaceKeys): PlaceKeys {
    if (input.line !== null && !isSlug(input.line)) {
      throw new InvalidMemorySetError(
        ['line'],
        'is the key of a line of the team, as in delivery',
      );
    }

    if (input.station !== null && !isSlug(input.station)) {
      throw new InvalidMemorySetError(
        ['station'],
        'is the key of a station of the line, as in implementation',
      );
    }

    if (input.station !== null && input.line === null) {
      throw new InvalidMemorySetError(
        ['station'],
        'needs the line it is on, in line',
      );
    }

    return { line: input.line, station: input.station };
  }

  /** Which of its keys names no line or station of the team yet; null when both are there or not given. */
  static missingIn(
    keys: PlaceKeys,
    lines: readonly LineLayout[],
  ): 'line' | 'station' | null {
    const { line, station } = MemorySetPlace.keys(keys);

    if (line === null) {
      return null;
    }

    const found = lines.find((each) => each.key === line);

    if (!found) {
      return 'line';
    }

    return station === null ||
      found.stations.some((each) => each.key === station)
      ? null
      : 'station';
  }

  static resolved(
    keys: PlaceKeys,
    lines: readonly LineLayout[],
  ): MemorySetPlace {
    const { line, station } = MemorySetPlace.keys(keys);

    if (line === null) {
      return new MemorySetPlace(null, null, null, null);
    }

    const found = lines.find((each) => each.key === line);

    if (!found) {
      throw new InvalidMemorySetError(
        ['line'],
        `names no line of the team; ${line} is not one`,
      );
    }

    if (station === null) {
      return new MemorySetPlace(line, null, found.id, null);
    }

    const stationFound = found.stations.find((each) => each.key === station);

    if (!stationFound) {
      throw new InvalidMemorySetError(
        ['station'],
        `names no station of the line ${line}; ${station} is not one`,
      );
    }

    return new MemorySetPlace(line, station, found.id, stationFound.id);
  }

  static rehydrate(input: {
    line: string | null;
    station: string | null;
    lineId: LineId | null;
    stationId: StationId | null;
  }): MemorySetPlace {
    if (
      (input.line === null) !== (input.lineId === null) ||
      (input.station === null) !== (input.stationId === null) ||
      (input.station !== null && input.line === null)
    ) {
      throw new InconsistentStateError(
        'memory set',
        'names a station without its line, or a key without its id',
      );
    }

    return new MemorySetPlace(
      input.line,
      input.station,
      input.lineId,
      input.stationId,
    );
  }

  get level(): MemoryScopeLevel {
    return this.station !== null
      ? 'station'
      : this.line !== null
        ? 'line'
        : 'team';
  }

  keyOf(name: MemoryName): MemoryKey {
    return MemoryKey.of({ line: this.line, station: this.station, name });
  }

  addressIn(teamKey: string): string {
    return [teamKey, this.line, this.station]
      .filter((each) => each !== null)
      .join('/');
  }

  /** Where under a team's memory folder its files are exported: nothing for the team, the line, or line/station. */
  get folder(): string {
    return [this.line, this.station].filter((each) => each !== null).join('/');
  }

  sameKeys(keys: PlaceKeys): boolean {
    return this.line === keys.line && this.station === keys.station;
  }

  /** Whether its line and station still exist in the team as it named them at its last apply. */
  /** Whether it names the same line and station ids, so a revision placed by the other is still placed right. */
  sameIds(other: MemorySetPlace): boolean {
    const same = <T extends { equals(id: T): boolean }>(
      one: T | null,
      two: T | null,
    ): boolean =>
      one === null ? two === null : two !== null && one.equals(two);

    return (
      same(this.lineId, other.lineId) && same(this.stationId, other.stationId)
    );
  }

  standsIn(lines: readonly LineLayout[]): boolean {
    return this.goneIn(lines) === null;
  }

  /** Which of its line or station no longer exists among the team's lines, so its memories apply nowhere; null while both do. */
  goneIn(lines: readonly LineLayout[]): 'line' | 'station' | null {
    const { lineId, stationId } = this;

    if (lineId === null) {
      return null;
    }

    const line = lines.find((each) => each.id.equals(lineId));

    if (line === undefined) {
      return 'line';
    }

    return stationId === null ||
      line.stations.some((each) => each.id.equals(stationId))
      ? null
      : 'station';
  }
}
