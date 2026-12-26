const MB = 1024 * 1024;

/** The most a request body takes on a route that the guards protect. */
export const ORDINARY_BODY_BYTES = 4 * MB;

/** The most a request body takes on the routes that accept a large one. */
export const LARGE_BODY_BYTES = 64 * MB;

/**
 * The most a request body takes on a route that anyone can call. A host sends what a call answered, up to 256 KB: a third
 * more in base64, or up to six times as much from an older host, which sends it as text in JSON.
 */
export const ANONYMOUS_BODY_BYTES = 2 * MB;

/** The most values of such a body. Egress reports 2,000 connections at once, which are 20,000. */
export const ANONYMOUS_BODY_VALUES = 50_000;
