import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '@/lib/date-format';
import {
  holdCauseOf,
  offlineWordsOf,
  pausedWordsOf,
  quietHostsOf,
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
        until: null,
      }),
    ).toBe(quiet);
    expect(
      quietHostsOf({
        reason: 'hosts-pull',
        since: SINCE,
        quiet: null,
        until: null,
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

describe('pausedWordsOf (R11-P3-4)', () => {
  it('says until when a run waits out its usage limit, and nothing for other waits', () => {
    const until = new Date();
    until.setHours(14, 20, 0, 0);

    expect(
      pausedWordsOf({
        reason: 'usage-limit',
        since: SINCE,
        quiet: null,
        until: until.toISOString(),
      }),
    ).toBe(
      `Paused: usage limit until ${formatDate(until, { hour: '2-digit', minute: '2-digit' })}.`,
    );
    expect(
      pausedWordsOf({
        reason: 'hosts-pull',
        since: SINCE,
        quiet: null,
        until: null,
      }),
    ).toBeNull();
    expect(pausedWordsOf(null)).toBeNull();
  });
});

describe('pausedWordsOf a rejected credential (R11-P3-14)', () => {
  it('says the model provider rejected the runner’s credential, in one sentence', () => {
    expect(
      pausedWordsOf({
        reason: 'rejected-credential',
        since: SINCE,
        quiet: null,
        until: SINCE,
      }),
    ).toBe('Paused: the model provider rejected the runner’s credential.');
  });
});

describe('holdCauseOf (R11-P3-91)', () => {
  it('names a usage limit and a rejected credential, so that a person can retry either, and nothing for other waits', () => {
    expect(
      holdCauseOf({
        reason: 'usage-limit',
        since: SINCE,
        quiet: null,
        until: SINCE,
      }),
    ).toBe('usage-limit');
    expect(
      holdCauseOf({
        reason: 'rejected-credential',
        since: SINCE,
        quiet: null,
        until: SINCE,
      }),
    ).toBe('rejected-credential');
    expect(
      holdCauseOf({
        reason: 'hosts-pull',
        since: SINCE,
        quiet: null,
        until: null,
      }),
    ).toBeNull();
    expect(holdCauseOf(null)).toBeNull();
  });
});
