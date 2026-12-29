import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { CronTime } from 'cron';

const FIELDS = 5;

export class CronRoutineCalendar implements RoutineCalendar {
  nextAfter(cron: string, timezone: string, from: Date): Date {
    if (cron.split(/\s+/).length !== FIELDS) {
      throw new Error('it must have five fields, as in 0 8 * * 1-5');
    }

    // The library takes the zone of the server then.
    if (!nonEmpty(timezone.trim())) {
      throw new Error('Invalid timezone.');
    }

    const due = new CronTime(cron, timezone).getNextDateFrom(from, timezone);
    const since = from.getTime() - due.toMillis();

    if (since < 0) {
      return due.toJSDate();
    }

    // This time comes twice, as the clocks go back, and the library took the first one. It goes by the offset of today, not
    // of the day that it is asked about.
    const wentBack = due.offset - due.plus({ milliseconds: since }).offset;

    return due.plus({ minutes: wentBack }).toJSDate();
  }
}
