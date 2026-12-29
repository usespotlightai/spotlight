import { InvalidRoutineError } from '@agents/domain/exceptions/invalid-routine.error';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import {
  DEFAULT_TIMEZONE,
  storedTimezone,
} from '@agents/domain/value-objects/routine-time-zone';
import type { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { sameJson } from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const EVERY_DAY = '0 0 * * *';

const MIN_GAP_MS = 15 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

export type StoredSchedule =
  | { readonly kind: 'once'; readonly at: string; readonly timezone: string }
  | {
      readonly kind: 'schedule';
      readonly cron: string;
      readonly timezone: string;
    }
  | {
      readonly kind: 'event';
      readonly event: string;
      readonly match: Readonly<Record<string, string>>;
    };

const valid = (
  calendar: RoutineCalendar,
  cron: string,
  timezone: string,
  message: string,
): void => {
  try {
    calendar.nextAfter(cron, timezone, new Date(0));
  } catch {
    throw new InvalidRoutineError(message);
  }
};

// Never at or before the moment asked for, even if the calendar says so. Otherwise a turn would be due again at once, and
// the agent would wake again and again.
const laterThan = (
  from: Date,
  { cron, timezone }: { readonly cron: string; readonly timezone: string },
  calendar: RoutineCalendar,
): Date => {
  const due = calendar.nextAfter(cron, timezone, from);

  if (due.getTime() > from.getTime()) {
    return due;
  }

  const tomorrow = new Date(from.getTime() + DAY_MS);
  const later = calendar.nextAfter(cron, timezone, tomorrow);

  return later.getTime() > tomorrow.getTime() ? later : tomorrow;
};

/** When a routine wakes its agent: once, again and again, or each time something happens outside. */
export class RoutineSchedule {
  private constructor(readonly value: StoredSchedule) {}

  static once(
    at: Date,
    timezone: string | null,
    calendar: RoutineCalendar,
    now: Date,
  ): RoutineSchedule {
    if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) {
      throw new InvalidRoutineError('A follow-up needs a time in the future.');
    }

    return new RoutineSchedule({
      kind: 'once',
      at: at.toISOString(),
      timezone: RoutineSchedule.known(timezone, calendar),
    });
  }

  static repeating(
    cron: string,
    timezone: string | null,
    calendar: RoutineCalendar,
  ): RoutineSchedule {
    const zone = RoutineSchedule.known(timezone, calendar);
    const written = cron.trim();

    valid(
      calendar,
      written,
      zone,
      `${written} isn’t a valid schedule. Use five cron fields, as in 0 8 * * 1-5.`,
    );

    return new RoutineSchedule({
      kind: 'schedule',
      cron: written,
      timezone: zone,
    });
  }

  static declared(trigger: RoutineTrigger): RoutineSchedule {
    return new RoutineSchedule(trigger.value);
  }

  static rehydrate(stored: StoredSchedule): RoutineSchedule {
    return new RoutineSchedule(
      stored.kind === 'event'
        ? stored
        : { ...stored, timezone: storedTimezone(stored.timezone) },
    );
  }

  private static known(
    timezone: string | null,
    calendar: RoutineCalendar,
  ): string {
    const zone = timezone?.trim() ?? DEFAULT_TIMEZONE;

    valid(
      calendar,
      EVERY_DAY,
      zone,
      `${nonEmpty(zone) ? zone : 'An empty name'} isn’t a known time zone. Use a name such as Europe/Luxembourg.`,
    );

    return zone;
  }

  get repeats(): boolean {
    return this.value.kind !== 'once';
  }

  get timezone(): string {
    return this.value.kind === 'event' ? DEFAULT_TIMEZONE : this.value.timezone;
  }

  /** Null for one that waits for an event. */
  firstDueAt(now: Date, calendar: RoutineCalendar): Date | null {
    switch (this.value.kind) {
      case 'once':
        return new Date(this.value.at);
      case 'schedule':
        return laterThan(now, this.value, calendar);
      case 'event':
        return null;
    }
  }

  /** The turn that follows one. It skips those missed since, and leaves 15 minutes between two. */
  nextDueAt(turn: Date, now: Date, calendar: RoutineCalendar): Date | null {
    if (this.value.kind !== 'schedule') {
      return null;
    }

    let due = laterThan(turn, this.value, calendar);

    // From one to the next, as a quarter of an hour after 2:50 may be 2:05 again when the clocks go back.
    while (due.getTime() < turn.getTime() + MIN_GAP_MS) {
      due = laterThan(due, this.value, calendar);
    }

    return due.getTime() > now.getTime()
      ? due
      : laterThan(now, this.value, calendar);
  }

  /** Whether the event is the one it waits for, with everything it must say. */
  matches(event: string, facts: Readonly<Record<string, string>>): boolean {
    return (
      this.value.kind === 'event' &&
      this.value.event === event &&
      Object.entries(this.value.match).every(
        ([field, value]) => facts[field] === value,
      )
    );
  }

  equals(other: RoutineSchedule): boolean {
    return (
      other instanceof RoutineSchedule &&
      sameJson({ ...this.value }, { ...other.value })
    );
  }
}
