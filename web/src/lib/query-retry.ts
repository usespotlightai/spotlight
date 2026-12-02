import { isUnreachable } from '@/lib/server-outage';

// About 11 s in all: long enough for a deploy to come back.
const UNREACHABLE_RETRIES = 4;
const OTHER_RETRIES = 1;

const RETRY_FIRST_MS = 1000;
const RETRY_LONGEST_MS = 4000;

export const retryQuery = (failures: number, thrown: unknown): boolean =>
  failures < (isUnreachable(thrown) ? UNREACHABLE_RETRIES : OTHER_RETRIES);

export const queryRetryDelay = (failures: number): number =>
  Math.min(RETRY_FIRST_MS * 2 ** failures, RETRY_LONGEST_MS);
