import type { StackWaitResponseDto } from '@/lib/api';
import type { NamedHarness } from '@/lib/harness-name';
import { t } from '@/lib/i18n';
import { waitWordsOf } from '@/lib/run';
import {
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
