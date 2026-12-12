import { stationConfigPartsOf } from '@work/infrastructure/persistence/drizzle/mappers/station-config-parts.mapper';
import { describe, expect, it } from 'vitest';

const STORED = {
  prompt: null,
  harness: 'claude-code',
  model: null,
  effort: null,
  profile: null,
  image: null,
  repositories: [],
  skills: [],
  tools: [],
  decisions: false,
  memories: true,
};

describe('a stored station config', () => {
  it('reads no memory files when it was ordered before stations read them', () => {
    expect(stationConfigPartsOf(STORED).memoryFiles).toEqual([]);
  });

  it('keeps the memory files it holds', () => {
    const memoryFiles = [{ key: 'queues', digest: 'a'.repeat(64) }];

    expect(
      stationConfigPartsOf({ ...STORED, memoryFiles }).memoryFiles,
    ).toEqual(memoryFiles);
  });
});
