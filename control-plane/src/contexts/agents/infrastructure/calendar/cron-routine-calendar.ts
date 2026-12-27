import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { CronTime } from 'cron';

const FIELDS = 5;

export class CronRoutineCalendar implements RoutineCalendar {
  nextAfter(cron: string, timezone: string, from: Date): Date {
    if (cron.split(/\s+/).length !== FIELDS) {
      throw new Error('it must have five fields, as in 0 8 * * 1-5');
    }

    return new CronTime(cron, timezone)
      .getNextDateFrom(from, timezone)
      .toJSDate();
  }
}
