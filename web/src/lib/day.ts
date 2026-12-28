import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';

export const sameDay = (one: string, other: string): boolean =>
  new Date(one).toDateString() === new Date(other).toDateString();

export const timeOf = (at: string): string =>
  formatDate(new Date(at), { hour: 'numeric', minute: '2-digit' });

const thisYear = (at: string): boolean =>
  new Date(at).getFullYear() === new Date().getFullYear();

/** The date of a time, with its year where it is not this one. */
export const dateOf = (at: string): string =>
  formatDate(new Date(at), {
    month: 'short',
    day: 'numeric',
    ...(thisYear(at) ? {} : { year: 'numeric' }),
  });

export const isToday = (at: string): boolean =>
  sameDay(at, new Date().toISOString());

export const dayOf = (at: string): string =>
  isToday(at) ? t('shared.dayMarker.today') : dateOf(at);

/** Whether a day belongs above a message. Today goes without saying at the start. */
export const needsDay = (before: string | undefined, at: string): boolean =>
  before === undefined ? !isToday(at) : !sameDay(before, at);
