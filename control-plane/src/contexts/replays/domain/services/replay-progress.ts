import type { Replay } from '@replays/domain/aggregates/replay.aggregate';

export interface ReplayProgress {
  readonly runsPlanned: number;
  readonly runsEnded: number;
  readonly runsInFlight: number;
}

export const progressOf = (replays: readonly Replay[]): ReplayProgress => {
  const entries = replays.flatMap((each) => each.entries);

  return {
    runsPlanned: entries.length,
    runsEnded: entries.filter((each) => each.hasEnded).length,
    runsInFlight: replays.flatMap((each) => each.runsInFlight).length,
  };
};
