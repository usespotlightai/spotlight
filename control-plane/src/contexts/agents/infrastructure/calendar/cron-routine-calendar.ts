import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { CronTime } from 'cron';

const FIELDS = 5;

type Moment = ReturnType<CronTime['getNextDateFrom']>;

const offsetAt = (moment: Moment, at: Date): number =>
  moment.plus({ milliseconds: at.getTime() - moment.toMillis() }).offset;

// When the clocks go back, some times come twice. Null for any but the second.
const firstOfTwo = (moment: Moment): Moment | null => {
  const before = moment.minus({ hours: 3 }).offset;
  const first = moment.minus({ minutes: before - moment.offset });

  return before > moment.offset && first.offset === before ? first : null;
};

export class CronRoutineCalendar implements RoutineCalendar {
  nextAfter(cron: string, timezone: string, from: Date): Date {
    if (cron.split(/\s+/).length !== FIELDS) {
      throw new Error('it must have five fields, as in 0 8 * * 1-5');
    }

    // The library takes the zone of the server then.
    if (!nonEmpty(timezone.trim())) {
      throw new Error('Invalid timezone.');
    }

    const times = new CronTime(cron, timezone);
    const everyHour = times.toJSON()[2] === '*';
    let due = this.after(times, timezone, from);

    // One that names its hours comes only the first time, unless it is asked for in between.
    while (!everyHour && firstOfTwo(due) && offsetAt(due, from) > due.offset) {
      due = this.after(times, timezone, due.toJSDate());
    }

    return due.toJSDate();
  }

  // Of a time that comes twice, the library takes one by the offset of today. This takes the first that is still to come.
  // An answer that is too late is known only for Antarctica/Troll, where the clocks move by two hours.
  private after(times: CronTime, timezone: string, from: Date): Moment {
    const due = times.getNextDateFrom(from, timezone);

    if (due.toMillis() <= from.getTime()) {
      return due.plus({ minutes: due.offset - offsetAt(due, from) });
    }

    const first = firstOfTwo(due);

    return first && first.toMillis() > from.getTime() ? first : due;
  }
}
