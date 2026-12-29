import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const DEFAULT_TIMEZONE = 'UTC';

const EVERY_DAY = '0 0 * * *';

export const isTimezone = (
  timezone: string,
  calendar: RoutineCalendar,
): boolean => {
  try {
    calendar.nextAfter(EVERY_DAY, timezone, new Date(0));

    return true;
  } catch {
    return false;
  }
};

// An empty one was taken before, and then the routine ran on the clock of the server.
export const storedTimezone = (timezone: string): string =>
  nonEmpty(timezone.trim()) ? timezone : DEFAULT_TIMEZONE;
