import type { StationConfigParts } from '@work/domain/value-objects/station-config.vo';

/** A station config as a dispatch keeps it: one ordered before stations read memory files has none. */
export type StoredStationConfigParts = Omit<
  StationConfigParts,
  'memoryFiles'
> & {
  readonly memoryFiles?: StationConfigParts['memoryFiles'];
};

export const stationConfigPartsOf = (
  stored: StoredStationConfigParts,
): StationConfigParts => ({ ...stored, memoryFiles: stored.memoryFiles ?? [] });

export const storedStationConfigPartsOf = (
  stored: StoredStationConfigParts | null,
): StationConfigParts | null => stored && stationConfigPartsOf(stored);
