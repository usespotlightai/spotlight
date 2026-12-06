const STATION_CHANGE_TEST_MODES = ['test', 'search'] as const;

export type StationChangeTestMode = (typeof STATION_CHANGE_TEST_MODES)[number];

const DEFAULT_MODE: StationChangeTestMode = 'test';

export const stationChangeTestModeOf = (
  raw: string | null,
): StationChangeTestMode | null =>
  raw === null
    ? DEFAULT_MODE
    : (STATION_CHANGE_TEST_MODES.find((each) => each === raw) ?? null);

// A fix for a pattern is tested in test mode only: a search proposes its own changes.
export const testsPatternIn = (mode: StationChangeTestMode): boolean =>
  mode === 'test';

export const admitsStation = (
  improved: { readonly lineKey: string; readonly stationKey: string },
  asked: { readonly line: string | null; readonly station: string | null },
): boolean =>
  (asked.line === null || asked.line === improved.lineKey) &&
  (asked.station === null || asked.station === improved.stationKey);
