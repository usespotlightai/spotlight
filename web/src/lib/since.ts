import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const since = (at: string): string => {
  const ago = Date.now() - new Date(at).getTime();

  if (ago < MINUTE) {
    return t('common.since.justNow');
  }
  if (ago < HOUR) {
    return t('common.since.minutesAgo', { minutes: Math.floor(ago / MINUTE) });
  }
  if (ago < DAY) {
    return t('common.since.hoursAgo', { hours: Math.floor(ago / HOUR) });
  }

  return formatDate(new Date(at), {
    month: 'short',
    day: 'numeric',
  });
};
