import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';

export const sameDay = (one: string, other: string): boolean =>
  new Date(one).toDateString() === new Date(other).toDateString();

export const timeOf = (at: string): string =>
  formatDate(new Date(at), { hour: 'numeric', minute: '2-digit' });

export const dayOf = (at: string): string =>
  sameDay(at, new Date().toISOString())
    ? t('shared.dayMarker.today')
    : formatDate(new Date(at), { month: 'short', day: 'numeric' });
