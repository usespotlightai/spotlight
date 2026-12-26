import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '@/lib/date-format';
import {
  heldHarnessOf,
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
        image: null,
        until: null,
        harness: null,
      }),
    ).toBe(quiet);
    expect(
      quietHostsOf({
        reason: 'hosts-pull',
        since: SINCE,
        quiet: null,
        image: null,
        until: null,
        harness: null,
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
      `Queued. dev-host is the only compatible host for this chat and has been offline since ${formatDate(new Date(SINCE), { hour: '2-digit', minute: '2-digit' })}.`,
    );
  });

  it('counts several hosts, and dates an outage of an earlier day by its day', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-29T09:00:00.000Z'));

    expect(
      offlineWordsOf({ hosts: ['dev-host', 'ci-host'], since: SINCE }, 'run'),
    ).toBe(
      `Queued. All 2 compatible hosts for this run have been offline since ${formatDate(new Date(SINCE), { month: 'short', day: 'numeric' })}.`,
    );
  });

  it('says no host is online when none is left to hear from', () => {
    expect(offlineWordsOf({ hosts: [], since: null }, 'run')).toBe(
      'Queued. No compatible host is online for this run.',
    );
    expect(offlineWordsOf({ hosts: [], since: null }, 'chat')).toBe(
      'Queued. No compatible host is online for this chat.',
    );
  });

  it('gives no time when it does not know since when the hosts are offline', () => {
    expect(offlineWordsOf({ hosts: ['dev-host'], since: null }, 'run')).toBe(
      'Queued. dev-host is the only compatible host for this run and is offline.',
    );
    expect(
      offlineWordsOf({ hosts: ['dev-host', 'ci-host'], since: null }, 'chat'),
    ).toBe('Queued. All 2 compatible hosts for this chat are offline.');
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
        image: null,
        until: until.toISOString(),
        harness: 'claude-code',
      }),
    ).toBe(
      `Paused until ${formatDate(until, { hour: '2-digit', minute: '2-digit' })} due to a usage limit.`,
    );
    expect(
      pausedWordsOf({
        reason: 'hosts-pull',
        since: SINCE,
        quiet: null,
        image: null,
        until: null,
        harness: null,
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
        image: null,
        until: SINCE,
        harness: 'claude-code',
      }),
    ).toBe('Paused: the model provider rejected the runner’s credential.');
  });
});

describe('heldHarnessOf (R11-P3-91)', () => {
  it('names the held harness, why and until when, so that a person can retry it, and nothing for other waits', () => {
    expect(
      heldHarnessOf({
        reason: 'usage-limit',
        since: SINCE,
        quiet: null,
        image: null,
        until: SINCE,
        harness: 'claude-code',
      }),
    ).toEqual({ harness: 'claude-code', cause: 'usage-limit', until: SINCE });
    expect(
      heldHarnessOf({
        reason: 'rejected-credential',
        since: SINCE,
        quiet: null,
        image: null,
        until: SINCE,
        harness: 'codex',
      }),
    ).toEqual({ harness: 'codex', cause: 'rejected-credential', until: SINCE });
    expect(
      heldHarnessOf({
        reason: 'hosts-pull',
        since: SINCE,
        quiet: null,
        image: null,
        until: null,
        harness: null,
      }),
    ).toBeNull();
    expect(heldHarnessOf(null)).toBeNull();
  });
});
