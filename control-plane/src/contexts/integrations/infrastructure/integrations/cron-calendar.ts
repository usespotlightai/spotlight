import type { CronCalendar } from '@integrations/domain/services/cron-calendar';
import { CronTime } from 'cron';

// Not the time zone of the server, whose clocks may go back.
const UTC = 'UTC';

export const cronCalendar: CronCalendar = {
  nextAfter: (expression, from) =>
    new CronTime(expression, UTC).getNextDateFrom(from, UTC).toJSDate(),
};
