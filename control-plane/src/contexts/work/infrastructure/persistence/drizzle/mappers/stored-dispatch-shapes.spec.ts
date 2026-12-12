import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  BriefedMemories,
  type BriefedMemoriesParts,
} from '@work/domain/value-objects/briefed-memories.vo';
import {
  BriefedTask,
  type BriefedTaskParts,
} from '@work/domain/value-objects/briefed-task.vo';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import {
  stationConfigPartsOf,
  type StoredStationConfigParts,
} from '@work/infrastructure/persistence/drizzle/mappers/station-config-parts.mapper';
import { describe, expect, it } from 'vitest';

/**
 * Real dispatches as the database holds them, from the dev stack with long text cut short. Every run stored before a
 * release keeps its shape, so a rename here is a rename of stored data: add a migration that rewrites what is stored,
 * then add the new shape beside the old one rather than editing it (R11-P3-37).
 */
interface StoredDispatchShapes {
  readonly briefedMemories: readonly BriefedMemoriesParts[];
  readonly briefedTask: readonly BriefedTaskParts[];
  readonly stationConfig: readonly {
    readonly parts: StoredStationConfigParts;
    readonly fingerprint: string;
  }[];
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fixture is what the database holds, and the readers below are what check it
const STORED = JSON.parse(
  readFileSync(join(__dirname, 'stored-dispatch-shapes.json'), 'utf8'),
) as StoredDispatchShapes;

describe('a dispatch as the database stores it', () => {
  it.each(STORED.briefedMemories.map((each, at) => [at, each]))(
    'reads briefed memories %i and writes them back unchanged',
    (_at, stored) => {
      expect(BriefedMemories.of(stored).value).toEqual(stored);
    },
  );

  it.each(STORED.briefedTask.map((each, at) => [at, each]))(
    'reads briefed task %i and writes it back unchanged',
    (_at, stored) => {
      expect(BriefedTask.rehydrate(stored).parts).toEqual(stored);
    },
  );

  it.each(STORED.stationConfig.map((each, at) => [at, each]))(
    'reads station config %i and writes it back unchanged',
    (_at, { parts, fingerprint }) => {
      const read = StationConfig.rehydrate(
        stationConfigPartsOf(parts),
        fingerprint,
      );

      expect(read.parts).toEqual(stationConfigPartsOf(parts));
      expect(read.fingerprint).toBe(fingerprint);
    },
  );
});
