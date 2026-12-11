import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import {
  type LineLayout,
  MemorySetPlace,
} from '@memory/domain/value-objects/memory-set-place.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const DELIVERY = LineId.of('line_1');
const IMPLEMENTATION = StationId.of('station_1');
const LINES: readonly LineLayout[] = [
  {
    id: DELIVERY,
    key: 'delivery',
    stations: [{ id: IMPLEMENTATION, key: 'implementation' }],
  },
];

describe('where a memory set applies', () => {
  it('resolves its line and station keys to the ids they name now', () => {
    const place = MemorySetPlace.resolved(
      { line: 'delivery', station: 'implementation' },
      LINES,
    );

    expect(place.lineId?.equals(DELIVERY)).toBe(true);
    expect(place.stationId?.equals(IMPLEMENTATION)).toBe(true);
    expect(place.goneIn(LINES)).toBeNull();
  });

  it('refuses a station without its line, and a key the team does not have', () => {
    expect(() =>
      MemorySetPlace.keys({ line: null, station: 'implementation' }),
    ).toThrow(InvalidMemorySetError);
    expect(() =>
      MemorySetPlace.resolved({ line: 'billing', station: null }, LINES),
    ).toThrow(InvalidMemorySetError);
    expect(() =>
      MemorySetPlace.resolved({ line: 'delivery', station: 'review' }, LINES),
    ).toThrow(InvalidMemorySetError);
  });

  it('says its line is gone once the team has no line with its id, and its station once the line lost it', () => {
    const atStation = MemorySetPlace.resolved(
      { line: 'delivery', station: 'implementation' },
      LINES,
    );
    const onLine = MemorySetPlace.resolved(
      { line: 'delivery', station: null },
      LINES,
    );
    const replaced: readonly LineLayout[] = [
      { id: LineId.of('line_2'), key: 'delivery', stations: [] },
    ];

    expect(onLine.goneIn(replaced)).toBe('line');
    expect(atStation.goneIn(replaced)).toBe('line');
    expect(
      atStation.goneIn([{ id: DELIVERY, key: 'delivery', stations: [] }]),
    ).toBe('station');
    expect(onLine.standsIn(replaced)).toBe(false);
  });

  it('names the key no line or station of the team has yet', () => {
    expect(
      MemorySetPlace.missingIn({ line: 'billing', station: null }, LINES),
    ).toBe('line');
    expect(
      MemorySetPlace.missingIn({ line: 'delivery', station: 'triage' }, LINES),
    ).toBe('station');
    expect(
      MemorySetPlace.missingIn(
        { line: 'delivery', station: 'implementation' },
        LINES,
      ),
    ).toBeNull();
    expect(
      MemorySetPlace.missingIn({ line: null, station: null }, []),
    ).toBeNull();
  });

  it('never is gone for the whole team', () => {
    expect(
      MemorySetPlace.resolved({ line: null, station: null }, []).goneIn([]),
    ).toBeNull();
  });
});
