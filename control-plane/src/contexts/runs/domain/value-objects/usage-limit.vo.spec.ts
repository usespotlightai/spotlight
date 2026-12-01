import {
  USAGE_LIMIT_HOLD_WITHOUT_RESET_MS,
  UsageLimit,
} from '@runs/domain/value-objects/usage-limit.vo';
import { describe, expect, it } from 'vitest';

const at = (iso: string) => new Date(iso);

describe('UsageLimit', () => {
  it('reads the weekly limit Claude Code reported on the dev stack, and its reset in UTC', () => {
    const limit = UsageLimit.foundIn(
      "Internal error: You've hit your weekly limit · resets 3pm (UTC)",
      at('2026-11-30T03:13:11Z'),
    );

    expect(limit?.resetsAt.toISOString()).toBe('2026-11-30T15:00:00.000Z');
    expect(limit?.resetKnown).toBe(true);
    expect(limit?.message).toBe(
      "You've hit your weekly limit · resets 3pm (UTC)",
    );
  });

  it('takes the next time the reset comes round, tomorrow when it has passed today', () => {
    expect(
      UsageLimit.foundIn(
        '5-hour limit reached ∙ resets 2am',
        at('2026-11-30T22:00:00Z'),
      )?.resetsAt.toISOString(),
    ).toBe('2026-12-01T02:00:00.000Z');
  });

  it('reads a reset in the zone the harness names', () => {
    expect(
      UsageLimit.foundIn(
        "You've hit your session limit · resets 4:30pm (America/New_York)",
        at('2026-11-30T12:00:00Z'),
      )?.resetsAt.toISOString(),
    ).toBe('2026-11-30T21:30:00.000Z');
    expect(
      UsageLimit.foundIn(
        'Claude usage limit reached. Your limit will reset at 9am (Europe/London).',
        at('2026-07-01T10:00:00Z'),
      )?.resetsAt.toISOString(),
    ).toBe('2026-07-02T08:00:00.000Z');
  });

  it('reads a reset on a named day', () => {
    expect(
      UsageLimit.foundIn(
        "You've hit your weekly limit · resets Dec 3, 3pm (UTC)",
        at('2026-11-30T03:00:00Z'),
      )?.resetsAt.toISOString(),
    ).toBe('2026-12-03T15:00:00.000Z');
  });

  it('reads the reset the SDK gives as seconds since the epoch', () => {
    expect(
      UsageLimit.foundIn(
        'Claude AI usage limit reached|1796050800',
        at('2026-11-30T03:00:00Z'),
      )?.resetsAt.toISOString(),
    ).toBe('2026-11-30T15:00:00.000Z');
  });

  it('holds for a short while when the harness names no usable reset', () => {
    const now = at('2026-11-30T03:00:00Z');

    for (const detail of [
      'Claude usage limit reached.',
      "You've hit your weekly limit · resets 3pm (Mars/Olympus)",
    ]) {
      const limit = UsageLimit.foundIn(detail, now);

      expect(limit?.resetKnown).toBe(false);
      expect(limit?.resetsAt.getTime()).toBe(
        now.getTime() + USAGE_LIMIT_HOLD_WITHOUT_RESET_MS,
      );
    }
  });

  it('reads the harness error behind the ACP method that failed', () => {
    expect(
      UsageLimit.foundIn(
        "session/prompt: Internal error: You've hit your weekly limit · resets 3pm (UTC)",
        at('2026-11-30T03:13:11Z'),
      )?.message,
    ).toBe("You've hit your weekly limit · resets 3pm (UTC)");
  });

  it('is no usage limit when the words come after the start of the error, or in text longer than a harness error', () => {
    const now = at('2026-11-30T03:00:00Z');

    for (const detail of [
      "Internal error: The tests failed. The log says: You've hit your weekly limit · resets 3pm (UTC)",
      'I added a banner for when the usage limit reached its maximum.',
      "Error: npm test failed\nYou've hit your weekly limit · resets 3pm (UTC)",
      `Claude usage limit reached. ${'x'.repeat(400)}`,
      'Usage limits reached a new high in the report.',
    ]) {
      expect(UsageLimit.foundIn(detail, now)).toBeNull();
    }
  });

  it('is no usage limit when a run failed for another reason', () => {
    const now = at('2026-11-30T03:00:00Z');

    for (const detail of [
      null,
      '',
      'Internal error: API Error: 429 rate limit exceeded, retry after 20s',
      'npm test failed: expected 3 to be 4',
      'The run reached its turn limit.',
    ]) {
      expect(UsageLimit.foundIn(detail, now)).toBeNull();
    }
  });
});
