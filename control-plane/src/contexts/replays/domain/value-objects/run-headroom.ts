import type { Money } from '@replays/domain/value-objects/money.vo';

// A replayed run may cost more than the live config's run it is priced by: half as much again.
export const RUN_HEADROOM = { parts: 3, of: 2 } as const;

// What these runs cost with that headroom, each priced by a run of the live config, rounded up.
export const withRunHeadroom = (perRun: Money, runs: number): Money =>
  perRun.scaledUp(RUN_HEADROOM.parts * runs, RUN_HEADROOM.of);
