import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '@/lib/date-format';
import {
  offlineWordsOf,
  quietHostsOf,
  resetWordsOf,
  usageLimitWordsOf,
} from '@/lib/run-waiting';

const SINCE = '2026-11-27T20:00:00.000Z';

describe('quietHostsOf', () => {
  it('names the offline hosts only for a run that waits for them', () => {
    const quiet = { hosts: ['dev-host'], since: SINCE };

    expect(
      quietHostsOf({
        reason: 'hosts-offline',
        since: SINCE,
        quiet,
        resumesAt: null,
      }),
    ).toBe(quiet);
    expect(
      quietHostsOf({
        reason: 'hosts-pull',
        since: SINCE,
        quiet: null,
        resumesAt: null,
      }),
    ).toBeNull();
    expect(quietHostsOf(null)).toBeNull();
  });
});

describe('offlineWordsOf', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('names the only offline host, and the time it went quiet today', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-27T20:30:00.000Z'));

    expect(offlineWordsOf({ hosts: ['dev-host'], since: SINCE }, 'chat')).toBe(
      `Queued: dev-host, the only host that can take this chat, has been offline since ${formatDate(new Date(SINCE), { hour: '2-digit', minute: '2-digit' })}.`,
    );
  });

  it('counts several hosts, and dates an outage of an earlier day by its day', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-29T09:00:00.000Z'));

    expect(
      offlineWordsOf({ hosts: ['dev-host', 'ci-host'], since: SINCE }, 'run'),
    ).toBe(
      `Queued: the 2 hosts that can take this run have been offline since ${formatDate(new Date(SINCE), { month: 'short', day: 'numeric' })}.`,
    );
  });

  it('says no host is online when none is left to hear from', () => {
    expect(offlineWordsOf({ hosts: [], since: null }, 'run')).toBe(
      'Queued: no host that can take this run is online.',
    );
    expect(offlineWordsOf({ hosts: [], since: null }, 'chat')).toBe(
      'Queued: no host that can take this chat is online.',
    );
  });

  it('gives no time when it does not know since when the hosts are offline', () => {
    expect(offlineWordsOf({ hosts: ['dev-host'], since: null }, 'run')).toBe(
      'Queued: dev-host, the only host that can take this run, has been offline.',
    );
    expect(
      offlineWordsOf({ hosts: ['dev-host', 'ci-host'], since: null }, 'chat'),
    ).toBe('Queued: the 2 hosts that can take this chat have been offline.');
  });
});

describe('usageLimitWordsOf', () => {
  it('says a run waits for the usage limit to reset, and when it starts again', () => {
    expect(
      usageLimitWordsOf({
        reason: 'usage-limit',
        since: SINCE,
        quiet: null,
        resumesAt: '2026-11-30T15:00:00.000Z',
      }),
    ).toMatch(
      /^Waiting for the usage limit to reset\. Starts again at (Nov 30, )?15:00 UTC\.$/,
    );
  });

  it('says nothing for a run that waits for another reason', () => {
    expect(
      usageLimitWordsOf({
        reason: 'no-pool-has-room',
        since: SINCE,
        quiet: null,
        resumesAt: null,
      }),
    ).toBeNull();
    expect(usageLimitWordsOf(null)).toBeNull();
  });
});

describe('resetWordsOf', () => {
  it('gives the reset in UTC, with its day when it is not today', () => {
    const now = new Date('2026-11-30T03:13:00.000Z');

    expect(resetWordsOf('2026-11-30T15:00:00.000Z', now)).toBe('15:00 UTC');
    expect(resetWordsOf('2026-12-03T15:00:00.000Z', now)).toMatch(
      /^Dec 3, 15:00 UTC$/,
    );
  });
});
