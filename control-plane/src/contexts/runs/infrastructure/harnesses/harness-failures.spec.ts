import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { HarnessFailures } from '@runs/infrastructure/harnesses/harness-failures';
import { describe, expect, it } from 'vitest';

describe('HarnessFailures', () => {
  it('tells a harness that exited at its provider’s usage limit from one whose agent failed (R10-36)', () => {
    const failures = new HarnessFailures();

    expect(
      failures.showsAUsageLimit(
        "Internal error: You've hit your 5-hour limit · resets 2:50am (UTC)",
      ),
    ).toBe(true);
    expect(
      failures.showsAUsageLimit('Claude AI usage limit reached|1796814000'),
    ).toBe(true);
    expect(
      failures.showsAUsageLimit('Error: 429 {"type":"rate_limit_error"}'),
    ).toBe(true);
    expect(failures.showsAUsageLimit('Internal error: ENOSPC')).toBe(false);
    expect(
      failures.showsAUsageLimit('The test suite went over its time limit'),
    ).toBe(false);
  });
});

describe('HarnessFailures.usageLimitResetIn (R11-P3-4)', () => {
  const failures = new HarnessFailures();
  const NOW = new Date('2026-12-10T11:46:00.000Z');
  const resetOf = (message: string, now = NOW) =>
    failures.usageLimitResetIn(message, now)?.toISOString() ?? null;

  it('reads the reset Claude Code names, as the next such time', () => {
    expect(
      resetOf(
        "Internal error: You've hit your 5-hour limit · resets 2:20pm (UTC)",
      ),
    ).toBe('2026-12-10T14:20:00.000Z');
    expect(resetOf("You've hit your 5-hour limit · resets 2am (UTC)")).toBe(
      '2026-12-11T02:00:00.000Z',
    );
    expect(
      resetOf("You've hit your 5-hour limit · resets 3pm (Europe/Berlin)"),
    ).toBe('2026-12-10T14:00:00.000Z');
    expect(
      resetOf("You've hit your weekly limit · resets Dec 12, 9am (UTC)"),
    ).toBe('2026-12-12T09:00:00.000Z');
    expect(
      resetOf("You've hit your weekly limit · resets Jan 2, 9am (UTC)"),
    ).toBe('2027-01-02T09:00:00.000Z');
  });

  it('reads the epoch an older harness appends', () => {
    expect(resetOf('Claude AI usage limit reached|1796814000')).toBe(
      '2026-12-09T11:00:00.000Z',
    );
  });

  it('reads no reset from a message that names none, or a zone it does not know', () => {
    expect(resetOf('Error: 429 {"type":"rate_limit_error"}')).toBeNull();
    expect(resetOf("You've hit your limit · resets 2pm (Mars/Olympus)")).toBe(
      null,
    );
  });
});

describe('HarnessFailures.showsARejectedCredential (R11-P3-14)', () => {
  const failures = new HarnessFailures();

  it('tells a provider that rejected the runner’s credential from a run whose agent failed', () => {
    expect(
      failures.showsARejectedCredential(
        'Authentication required: Failed to authenticate. API Error: 401 Invalid bearer token',
      ),
    ).toBe(true);
    expect(
      failures.showsARejectedCredential(
        'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired"}}',
      ),
    ).toBe(true);
    expect(
      failures.showsARejectedCredential('Invalid API key · Please run /login'),
    ).toBe(true);
    expect(
      failures.showsARejectedCredential('unexpected status 401 Unauthorized'),
    ).toBe(true);
    expect(
      failures.showsARejectedCredential(
        'Error: expected the endpoint to return 401 for a missing session',
      ),
    ).toBe(false);
    expect(
      failures.showsARejectedCredential(
        "fatal: Authentication failed for 'https://github.com/acme/app.git/'",
      ),
    ).toBe(false);
    expect(
      failures.showsARejectedCredential(
        'error: RPC failed; HTTP 401 curl 22 The requested URL returned error: 401',
      ),
    ).toBe(false);
    expect(failures.showsARejectedCredential('Internal error: ENOSPC')).toBe(
      false,
    );
    expect(
      failures.showsARejectedCredential(
        "You've hit your 5-hour limit · resets 2:20pm (UTC)",
      ),
    ).toBe(false);
  });
});

describe('HarnessFailures.showsARefusalByEgress', () => {
  const failures = new HarnessFailures();

  it('knows the words with which egress turns a sandbox away, which it says in its Go code', () => {
    const words = 'Egress does not know this sandbox.';

    expect(failures.showsARefusalByEgress(`API Error: 407 ${words}`)).toBe(
      true,
    );
    expect(
      failures.showsARefusalByEgress('API Error: 401 Invalid bearer token'),
    ).toBe(false);
    // Another proxy on the way.
    expect(
      failures.showsARefusalByEgress(
        'API Error: 407 Proxy Authentication Required',
      ),
    ).toBe(false);
    expect(
      readFileSync(
        join(__dirname, '../../../../../../data-plane/egress/serve/serve.go'),
        'utf8',
      ),
    ).toContain(words);
  });
});
