import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const DEFAULT_TIMEZONE = 'UTC';

// An empty one was taken before, and then the routine ran on the clock of the server.
export const storedTimezone = (timezone: string): string =>
  nonEmpty(timezone.trim()) ? timezone : DEFAULT_TIMEZONE;
