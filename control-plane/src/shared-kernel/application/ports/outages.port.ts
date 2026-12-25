export const OUTAGES = Symbol('OUTAGES');

/** Tells an outage of what all work needs, as the database or the key service, from a piece of work that fails on its own. */
export interface OutagesPort {
  isOutage(error: unknown): boolean;
}
