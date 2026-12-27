import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { sameJson } from '@shared-kernel/domain/json-value';
import { isDottedName } from '@shared-kernel/domain/value-objects/identifier-shapes';

const DEFAULT_TIMEZONE = 'UTC';

type Trigger =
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

const reasoned = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** What wakes an agent for a routine: the times of a cron expression in a time zone, or an event from outside. */
export class RoutineTrigger {
  private constructor(readonly value: Trigger) {}

  static schedule(
    written: { cron: string; timezone?: string | undefined },
    calendar: RoutineCalendar,
  ): RoutineTrigger {
    const cron = written.cron.trim();
    const timezone = written.timezone?.trim() ?? DEFAULT_TIMEZONE;

    try {
      calendar.nextAfter(cron, timezone, new Date(0));
    } catch (error) {
      throw new InvalidAgentError(
        ['cron'],
        `is not a valid schedule (${reasoned(error)})`,
      );
    }

    return new RoutineTrigger({ kind: 'schedule', cron, timezone });
  }

  static event(written: {
    event: string;
    match?: Readonly<Record<string, string>> | undefined;
  }): RoutineTrigger {
    const event = written.event.trim();

    if (!isDottedName(event)) {
      throw new InvalidAgentError(
        ['on'],
        'must name an event, as in github.checks.failed',
      );
    }

    return new RoutineTrigger({
      kind: 'event',
      event,
      match: { ...written.match },
    });
  }

  static rehydrate(stored: Trigger): RoutineTrigger {
    return new RoutineTrigger(stored);
  }

  equals(other: RoutineTrigger): boolean {
    return sameJson({ ...this.value }, { ...other.value });
  }
}
