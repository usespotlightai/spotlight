// How long Spotlight makes no provision call to a push pool, or none for one image in it, after a 429. Its Retry-After decides, kept between 1 second and 10 minutes. Without one, the wait doubles from 5 seconds with each 429 in a row, up to a minute. The 429s of calls made together count as one.
const FIRST_MS = 5_000;

const LONGEST_GUESS_MS = 60_000;

const SHORTEST_MS = 1_000;

const LONGEST_MS = 10 * 60_000;

export const provisionHoldMs = (
  retryAfterMs: number | null,
  streak: number,
): number => {
  if (retryAfterMs !== null) {
    return Math.min(LONGEST_MS, Math.max(SHORTEST_MS, retryAfterMs));
  }

  return Math.min(
    LONGEST_GUESS_MS,
    FIRST_MS * 2 ** Math.max(0, Math.min(streak, 16) - 1),
  );
};
