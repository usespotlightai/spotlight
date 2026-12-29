import type { PlannedRoutineResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { listOf } from '@/lib/list-format';
import { nonEmpty } from '@/lib/non-empty';

export type AgentPlan = PlannedRoutineResponseDto;

// The first of these was a Sunday, day 0 of a cron.
const SUNDAY = Date.UTC(2023, 0, 1);

const DAY_MS = 86_400_000;

const NUMBER = /^\d+$/;

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const clock = (hour: string, minute: string): string =>
  formatDate(new Date(Date.UTC(2023, 0, 1, Number(hour), Number(minute))), {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  });

const dayNumber = (day: string): number | null => {
  const named = DAY_NAMES.indexOf(day.toLowerCase());

  if (named !== -1) {
    return named;
  }

  return NUMBER.test(day) ? Number(day) % 7 : null;
};

const dayName = (day: number): string =>
  formatDate(new Date(SUNDAY + day * DAY_MS), {
    weekday: 'long',
    timeZone: 'UTC',
  });

const everyFew = (field: string): number | null => {
  const step = /^\*\/(\d+)$/.exec(field)?.at(1);

  return step === undefined ? null : Number(step);
};

const onDays = (days: string, time: string): string | null => {
  if (days === '*') {
    return t('agents.plan.daily', { time });
  }

  if (/^(1-5|mon-fri)$/i.test(days)) {
    return t('agents.plan.weekdays', { time });
  }

  const numbers = days.split(',').map(dayNumber);
  const known = numbers.filter((day) => day !== null);

  return known.length === numbers.length
    ? t('agents.plan.days', { days: listOf(known.map(dayName)), time })
    : null;
};

/** When a cron is due, in words. Null for one that is too unusual to say. */
export const cronWords = (cron: string): string | null => {
  const [minute = '', hour = '', date = '', month = '', days = ''] = cron
    .trim()
    .split(/\s+/);

  if (month !== '*') {
    return null;
  }

  if (date === '*' && days === '*' && hour === '*') {
    const minutes = everyFew(minute);

    if (minutes !== null) {
      return t('agents.plan.minutes', { minutes });
    }

    return NUMBER.test(minute) ? t('agents.plan.hourly') : null;
  }

  const hours = everyFew(hour);

  if (hours !== null && NUMBER.test(minute) && date === '*' && days === '*') {
    return t('agents.plan.hours', { hours });
  }

  if (!NUMBER.test(minute) || !NUMBER.test(hour)) {
    return null;
  }

  const time = clock(hour, minute);

  if (date === '*') {
    return onDays(days, time);
  }

  return NUMBER.test(date) && days === '*'
    ? t('agents.plan.monthly', { day: date, time })
    : null;
};

const moment = (at: string): string =>
  formatDate(new Date(at), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const placeOf = (zone: string): string =>
  zone.replace(/^.*\//, '').replaceAll('_', ' ');

/** When a plan is due, for a reader in a time zone. */
export const whenOf = (
  { at, cron, on, timezone, nextDueAt }: AgentPlan,
  zone: string,
): string => {
  if (nonEmpty(at)) {
    return moment(at);
  }

  if (nonEmpty(on)) {
    return t('agents.plan.event', { event: on });
  }

  const words = nonEmpty(cron) ? cronWords(cron) : null;

  if (words !== null) {
    return timezone === zone
      ? words
      : t('agents.plan.otherZone', {
          schedule: words,
          place: placeOf(timezone),
        });
  }

  return nonEmpty(nextDueAt)
    ? t('agents.plan.next', { when: moment(nextDueAt) })
    : t('agents.plan.repeats');
};
