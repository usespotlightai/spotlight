import type { QuietHostsResponseDto, RunWaitingResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { workspacePath } from '@/lib/workspace';

export type RunWaiting = RunWaitingResponseDto;

export type QuietHosts = QuietHostsResponseDto;

// The queued work a wait is about, as its words name it.
export type WaitingWork = 'chat' | 'run' | 'judging run' | 'replay run';

const WORK_NAMES: Record<WaitingWork, string> = {
  chat: t('runs.runWaiting.chat'),
  run: t('runs.runWaiting.run'),
  'judging run': t('runs.runWaiting.judgingRun'),
  'replay run': t('runs.runWaiting.replayRun'),
};

export const workName = (work: WaitingWork): string => WORK_NAMES[work];

// The control plane says a queued run waits for hosts that are all offline, and names them.
export const quietHostsOf = (
  waiting: RunWaiting | null | undefined,
): QuietHosts | null =>
  waiting?.reason === 'hosts-offline' ? waiting.quiet : null;

const sameDay = (one: Date, other: Date): boolean =>
  one.toDateString() === other.toDateString();

const offlineAt = (at: string): string => {
  const since = new Date(at);

  return sameDay(since, new Date())
    ? formatDate(since, { hour: '2-digit', minute: '2-digit' })
    : formatDate(since, { month: 'short', day: 'numeric' });
};

const resetAt = (at: string): string => {
  const until = new Date(at);

  return sameDay(until, new Date())
    ? formatDate(until, { hour: '2-digit', minute: '2-digit' })
    : formatDate(until, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
};

// A queued run whose model account met its usage limit says when it starts by itself; one whose credential the model provider rejected says so (R11-P3-14).
export const pausedWordsOf = (
  waiting: RunWaiting | null | undefined,
): string | null => {
  if (waiting?.reason === 'rejected-credential') {
    return t('runs.runWaiting.pausedTheModelProviderRejected');
  }

  return waiting?.reason === 'usage-limit' && waiting.until !== null
    ? t('runs.runWaiting.pausedUsageLimitUntilUntil', {
        until: resetAt(waiting.until),
      })
    : null;
};

// The run's held harness, why and until when, so that a person can retry it: after a fix of its credential, or after a switch to another account (R11-P3-14, R11-P3-91).
export type HeldHarness = {
  harness: string;
  cause: 'usage-limit' | 'rejected-credential';
  until: string;
};

export const heldHarnessOf = (
  waiting: RunWaiting | null | undefined,
): HeldHarness | null =>
  (waiting?.reason === 'usage-limit' ||
    waiting?.reason === 'rejected-credential') &&
  waiting.harness !== null &&
  waiting.until !== null
    ? { harness: waiting.harness, cause: waiting.reason, until: waiting.until }
    : null;

export const secretsPath = (slug: string): string =>
  `${workspacePath(slug)}/settings/secrets`;

export const offlineWordsOf = (
  quiet: QuietHosts,
  work: WaitingWork,
): string => {
  const what = workName(work);
  const count = quiet.hosts.length;
  const only = quiet.hosts.at(0);

  if (only === undefined) {
    return t('runs.runWaiting.queuedNoHostThatCan', { what });
  }

  if (quiet.since === null) {
    return count === 1
      ? t('runs.runWaiting.queuedOnlyHostOffline', { host: only, what })
      : t('runs.runWaiting.queuedHostsOffline', { count, what });
  }

  const since = offlineAt(quiet.since);

  return count === 1
    ? t('runs.runWaiting.queuedOnlyHostOfflineSince', {
        host: only,
        what,
        since,
      })
    : t('runs.runWaiting.queuedHostsOfflineSince', { count, what, since });
};
