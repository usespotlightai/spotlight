export const OUTAGES = Symbol('OUTAGES');

/** Tells a store that cannot be reached, which stops all work, from a piece of work that fails on its own. */
export interface OutagesPort {
  isOutage(error: unknown): boolean;
}
