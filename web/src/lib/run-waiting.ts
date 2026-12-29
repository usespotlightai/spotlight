import type { QuietHostsResponseDto, RunWaitingResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { workspacePath } from '@/lib/workspace';

export type RunWaiting = RunWaitingResponseDto;

// A wait of other work than a run may say less of it.
type WaitWith<K extends keyof RunWaiting> = Pick<RunWaiting, K> &
  Partial<RunWaiting>;

export type QuietHosts = QuietHostsResponseDto;

// The queued work a wait is about, as its words name it.
export type WaitingWork =
  | 'chat'
  | 'run'
  | 'judging run'
  | 'replay run'
  | 'drafting run';

const WORK_NAMES: Record<WaitingWork, string> = {
  chat: t('runs.runWaiting.work.chat'),
  run: t('runs.runWaiting.work.run'),
  'judging run': t('runs.runWaiting.work.judgingRun'),
  'replay run': t('runs.runWaiting.work.replayRun'),
  'drafting run': t('runs.runWaiting.work.draftingRun'),
};

export const workName = (work: WaitingWork): string => WORK_NAMES[work];

// The control plane says a queued run waits for hosts that are all offline, and names them.
export const quietHostsOf = (
  waiting: WaitWith<'reason' | 'quiet'> | null | undefined,
): QuietHosts | null =>
  waiting?.reason === 'hosts-offline' ? waiting.quiet : null;

const sameDay = (one: Date, other: Date): boolean =>
  one.toDateString() === other.toDateString();

export const isToday = (at: Date): boolean => sameDay(at, new Date());

const offlineAt = (at: string): string => {
  const since = new Date(at);

  return isToday(since)
    ? formatDate(since, { hour: '2-digit', minute: '2-digit' })
    : formatDate(since, { month: 'short', day: 'numeric' });
};

// The time, with its day unless that is today.
export const untilOf = (at: string): string => {
  const until = new Date(at);

  return isToday(until)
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
  waiting: WaitWith<'reason' | 'until'> | null | undefined,
): string | null => {
  if (waiting?.reason === 'rejected-credential') {
    return t('runs.runWaiting.pausedCredentialRejected');
  }

  return waiting?.reason === 'usage-limit' && waiting.until !== null
    ? t('runs.runWaiting.pausedUsageLimit', {
        until: untilOf(waiting.until),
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
    return t('runs.runWaiting.noHostOnline', { what });
  }

  if (quiet.since === null) {
    return count === 1
      ? t('runs.runWaiting.onlyHostOffline', { host: only, what })
      : t('runs.runWaiting.hostsOffline', { count, what });
  }

  const since = offlineAt(quiet.since);

  return count === 1
    ? t('runs.runWaiting.onlyHostOfflineSince', {
        host: only,
        what,
        since,
      })
    : t('runs.runWaiting.hostsOfflineSince', { count, what, since });
};
