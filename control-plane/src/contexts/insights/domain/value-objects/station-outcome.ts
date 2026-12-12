// A run's station success (#1360): it succeeded, its work came back, or nobody can tell yet.
export const STATION_OUTCOMES = [
  'succeeded',
  'came-back',
  'no-verdict',
] as const;

export type StationOutcome = (typeof STATION_OUTCOMES)[number];

export const stationOutcomeOf = (verdict: boolean | null): StationOutcome =>
  verdict === null ? 'no-verdict' : verdict ? 'succeeded' : 'came-back';
