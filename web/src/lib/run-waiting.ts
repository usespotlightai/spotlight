import type { QuietHostsResponseDto, RunWaitingResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { nonEmpty } from '@/lib/non-empty';

export type RunWaiting = RunWaitingResponseDto;

export type QuietHosts = QuietHostsResponseDto;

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

export const offlineWordsOf = (
  quiet: QuietHosts,
  what: 'chat' | 'run',
): string => {
  const only = quiet.hosts.at(0);
  const since = quiet.since === null ? '' : ` since ${offlineAt(quiet.since)}`;

  if (only === undefined) {
    return `Queued: no host that can take this ${what} is online.`;
  }

  return quiet.hosts.length === 1
    ? `Queued: ${only}, the only host that can take this ${what}, has been offline${since}.`
    : `Queued: the ${quiet.hosts.length} hosts that can take this ${what} have been offline${since}.`;
};

const sameUtcDay = (one: Date, other: Date): boolean =>
  one.toISOString().slice(0, 10) === other.toISOString().slice(0, 10);

// When a usage limit resets, in UTC as the harness says it: "15:00 UTC", or "Dec 3, 15:00 UTC" on another day.
export const resetWordsOf = (at: string, now: Date = new Date()): string => {
  const reset = new Date(at);
  const time = formatDate(reset, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  });

  return sameUtcDay(reset, now)
    ? `${time} UTC`
    : `${formatDate(reset, { month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${time} UTC`;
};

// The control plane says a queued run waits for the usage limit of the workspace's harness account to reset, and when it does.
export const usageLimitWordsOf = (
  waiting: RunWaiting | null | undefined,
): string | null =>
  waiting?.reason === 'usage-limit' && nonEmpty(waiting.resumesAt)
    ? `Waiting for the usage limit to reset. Starts again at ${resetWordsOf(waiting.resumesAt)}.`
    : null;
