import { isUnreachable } from '@/lib/server-outage';

// While Spotlight's server can't be reached, a read tries again a few times
// at short steps (about 11 s in all, enough for a deploy to come back), and
// then says it could not be loaded, with Try again. It used to try 6 times
// over 35–45 s behind a skeleton (QA R6-32). Other failures try once more.
const UNREACHABLE_RETRIES = 4;
const OTHER_RETRIES = 1;

const RETRY_FIRST_MS = 1000;
const RETRY_LONGEST_MS = 4000;

export const retryQuery = (failures: number, thrown: unknown): boolean =>
  failures < (isUnreachable(thrown) ? UNREACHABLE_RETRIES : OTHER_RETRIES);

export const queryRetryDelay = (failures: number): number =>
  Math.min(RETRY_FIRST_MS * 2 ** failures, RETRY_LONGEST_MS);
