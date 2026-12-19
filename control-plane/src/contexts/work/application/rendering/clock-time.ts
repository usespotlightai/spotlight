/** A time a run reads, to the minute, in UTC. */
export const clockTime = (at: Date): string =>
  `${at.toISOString().slice(11, 16)} UTC`;
