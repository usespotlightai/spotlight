const MB = 1024 * 1024;

/** The most a request body takes, anybody's and on every route. */
export const ORDINARY_BODY_BYTES = 4 * MB;

/** The most a request body takes on the routes that accept a large one. */
export const LARGE_BODY_BYTES = 64 * MB;
