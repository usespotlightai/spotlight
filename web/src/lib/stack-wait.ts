import type { StackWaitResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import type { NamedHarness } from '@/lib/harness-name';
import { t } from '@/lib/i18n';
import { waitWordsOf } from '@/lib/run';
import {
  isToday,
  offlineWordsOf,
  pausedWordsOf,
  quietHostsOf,
  untilOf,
} from '@/lib/run-waiting';

export type StackWait = StackWaitResponseDto;

const DRAFTING = 'drafting run';

// Nothing about the stack itself keeps it: the harness that drafts it is held.
export const isStackHeld = ({ reason }: StackWait): boolean =>
  reason === 'usage-limit' || reason === 'rejected-credential';

// The limit resets after Spotlight gave the stack up, so its end is of no use to anyone.
const stopsWordsOf = (stopsAt: string): string => {
  const at = new Date(stopsAt);
  const time = formatDate(at, { hour: '2-digit', minute: '2-digit' });

  return isToday(at)
    ? t('changes.stackWait.usageLimitStopsToday', { time })
    : t('changes.stackWait.usageLimitStopsLater', {
        day: formatDate(at, { month: 'short', day: 'numeric' }),
        time,
      });
};

// What a stack that is not drafted yet waits for, as other queued work says it where a runner is missing.
export const stackWaitWordsOf = (
  wait: StackWait,
  harnesses?: readonly NamedHarness[],
): string => {
  const { reason, until, image, harness } = wait;

  if (reason === 'shared-draft') {
    return t('changes.stackWait.sharedDraft');
  }
  if (reason === 'next-try') {
    return until === null
      ? t('changes.stackWait.other')
      : t('changes.stackWait.nextTry', { until: untilOf(until) });
  }

  if (reason === 'usage-limit' && wait.stopsAt !== null) {
    return stopsWordsOf(wait.stopsAt);
  }

  const waiting = { reason, until, image, harness, quiet: wait.quiet };
  const quiet = quietHostsOf(waiting);

  return (
    (quiet
      ? offlineWordsOf(quiet, DRAFTING)
      : (pausedWordsOf(waiting) ??
        waitWordsOf(waiting, DRAFTING, harnesses))) ??
    t('changes.stackWait.other')
  );
};
