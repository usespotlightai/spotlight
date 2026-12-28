import { describe, expect, it } from 'vitest';

import { formatDate } from '@/lib/date-format';
import {
  isStackHeld,
  type StackWait,
  stackWaitWordsOf,
} from '@/lib/stack-wait';
import { stackWait } from '@/test/fixtures/change-stack-cases';
import { partial } from '@/test/partial';

const soon = new Date();

const AT = formatDate(soon, { hour: '2-digit', minute: '2-digit' });

const until = soon.toISOString();

const nextWeek = new Date(soon.getTime() + 7 * 24 * 60 * 60_000);

const DAY = formatDate(nextWeek, { month: 'short', day: 'numeric' });

describe('what a change stack waits for', () => {
  it.each<[StackWait, string]>([
    [
      stackWait('shared-draft'),
      'Waiting for another change stack of the same change, so Spotlight can reuse its layers.',
    ],
    [
      stackWait('next-try', { until }),
      `Spotlight didn’t get a usable draft and will try again at ${AT}.`,
    ],
    [
      stackWait('usage-limit', { until }),
      `Paused until ${AT} due to a usage limit.`,
    ],
    [
      stackWait('usage-limit', { stopsAt: until }),
      `Paused due to a usage limit. Spotlight stops waiting at ${AT}.`,
    ],
    [
      stackWait('usage-limit', { stopsAt: nextWeek.toISOString() }),
      `Paused due to a usage limit. Spotlight stops waiting on ${DAY} at ${AT}.`,
    ],
    [
      stackWait('rejected-credential', { stopsAt: until }),
      'Paused: the model provider rejected the runner’s credential.',
    ],
    [
      stackWait('rejected-credential', { until }),
      'Paused: the model provider rejected the runner’s credential.',
    ],
    [
      stackWait('hosts-pull'),
      'Waiting for a host in a pull pool or trust to pick up this drafting run.',
    ],
    [
      stackWait('hosts-offline', {
        quiet: { hosts: ['build-box'], since: null },
      }),
      'Queued. build-box is the only compatible host for this drafting run and is offline.',
    ],
    [
      stackWait('harness-unavailable', { harness: 'claude-code' }),
      'No online host has Claude Code in the image for this drafting run. Add it to the image or start a compatible host.',
    ],
  ])('says it in words: $reason', (wait, words) => {
    expect(
      stackWaitWordsOf(wait, [{ id: 'claude-code', name: 'Claude Code' }]),
    ).toBe(words);
  });

  it('says that it waits for a reason only a newer server knows', () => {
    const newer: object = {
      ...stackWait('no-pool-matches'),
      reason: 'something-new',
    };
    const wait = partial<StackWait>(newer);

    expect(stackWaitWordsOf(wait)).toBe(
      'Waiting for Spotlight to generate the change stack.',
    );
  });

  it('is held only where its harness is', () => {
    expect(isStackHeld(stackWait('usage-limit'))).toBe(true);
    expect(isStackHeld(stackWait('rejected-credential'))).toBe(true);
    expect(isStackHeld(stackWait('next-try'))).toBe(false);
    expect(isStackHeld(stackWait('no-pool-has-room'))).toBe(false);
  });
});
