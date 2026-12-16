// How far Spotlight's clock runs ahead of the wall clock, to the second: none unless a clock was moved for testing.
export const clockLeadMsOf = (spotlight: Date, wall: Date): number =>
  Math.round((spotlight.getTime() - wall.getTime()) / 1_000) * 1_000;

// A time another system stamped, such as GitHub, read on Spotlight's clock.
export const onSpotlightClock = (stamped: Date, leadMs: number): Date =>
  new Date(stamped.getTime() + leadMs);
